using System;
using System.IO;
using System.Net;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace ZalvryxPulseX.Http;

internal sealed class LocalAuthServer
{
    private readonly int _port;
    private readonly byte[] _tokenBytes;
    private readonly string _tokenHex;
    private readonly string _tokenFilePath;

    public string TokenFilePath => _tokenFilePath;

    public LocalAuthServer(int port)
    {
        _port = port;
        _tokenBytes = RandomNumberGenerator.GetBytes(32);
        _tokenHex = Convert.ToHexString(_tokenBytes).ToLowerInvariant();
        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string secDir = Path.Combine(localApp, "ZalvryxHost", "security");
        Directory.CreateDirectory(secDir);
        _tokenFilePath = Path.Combine(secDir, $"pulsex_{port}.token");
        WriteRestrictedTokenFile(_tokenFilePath, _tokenHex);
    }

    private static void WriteRestrictedTokenFile(string filePath, string token)
    {
        File.WriteAllText(filePath, token, new UTF8Encoding(false));
        try
        {
            var currentUser = WindowsIdentity.GetCurrent().User;
            if (currentUser != null)
            {
                var fi = new FileInfo(filePath);
                var security = new FileSecurity();
                security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
                security.AddAccessRule(new FileSystemAccessRule(
                    currentUser,
                    FileSystemRights.FullControl,
                    AccessControlType.Allow));
                fi.SetAccessControl(security);
            }
        }
        catch { }
    }

    public bool IsHostValid(HttpListenerRequest req)
    {
        string host = (req.Headers["Host"] ?? "").Trim().ToLowerInvariant();
        return host == $"127.0.0.1:{_port}" || host == $"localhost:{_port}";
    }

    public bool HasExternalOrigin(HttpListenerRequest req)
    {
        string origin = req.Headers["Origin"];
        if (string.IsNullOrWhiteSpace(origin)) return false;
        string o = origin.Trim().ToLowerInvariant();
        return o != $"http://127.0.0.1:{_port}" && o != $"http://localhost:{_port}";
    }

    public bool IsTokenValid(HttpListenerRequest req)
    {
        string provided = (req.Headers["X-Pulse-Token"] ?? "").Trim().ToLowerInvariant();
        if (provided.Length != _tokenHex.Length) return false;
        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(provided),
            Encoding.UTF8.GetBytes(_tokenHex));
    }

    public static async Task WriteJsonAsync(HttpListenerResponse resp, int statusCode, object payload)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
        resp.StatusCode = statusCode;
        resp.ContentType = "application/json; charset=utf-8";
        resp.ContentLength64 = bytes.Length;
        await resp.OutputStream.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
        resp.Close();
    }

    public async Task RunAsync(Func<string, JsonObject, Task<object>> router, CancellationTokenSource cts, HttpListener listener)
    {
        while (!cts.IsCancellationRequested)
        {
            HttpListenerContext ctx;
            try { ctx = await listener.GetContextAsync().ConfigureAwait(false); }
            catch { break; }

            _ = Task.Run(async () =>
            {
                try
                {
                    if (!IsHostValid(ctx.Request) || HasExternalOrigin(ctx.Request))
                    {
                        await WriteJsonAsync(ctx.Response, 403, new { ok = false, error_code = "FORBIDDEN_ORIGIN_OR_HOST", error = "Host o Origin no autorizado." }).ConfigureAwait(false);
                        return;
                    }
                    if (!IsTokenValid(ctx.Request))
                    {
                        await WriteJsonAsync(ctx.Response, 401, new { ok = false, error_code = "UNAUTHORIZED", error = "Token X-Pulse-Token inválido o ausente." }).ConfigureAwait(false);
                        return;
                    }

                    string path = ctx.Request.Url?.AbsolutePath?.ToLowerInvariant() ?? "/";
                    JsonObject body = new();
                    if (ctx.Request.HasEntityBody)
                    {
                        using var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8);
                        string raw = await sr.ReadToEndAsync().ConfigureAwait(false);
                        if (!string.IsNullOrWhiteSpace(raw))
                            try { body = JsonNode.Parse(raw)?.AsObject() ?? new JsonObject(); } catch { }
                    }

                    object resp = await router(path, body).ConfigureAwait(false);
                    await WriteJsonAsync(ctx.Response, 200, resp).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    try
                    {
                        await WriteJsonAsync(ctx.Response, 500, new { ok = false, error = ex.Message }).ConfigureAwait(false);
                    }
                    catch { }
                }
            });
        }
    }
}
