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

namespace SakiroShunX.Http;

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
        string secDir = Path.Combine(localApp, "SakiroHost", "security");
        Directory.CreateDirectory(secDir);
        _tokenFilePath = Path.Combine(secDir, $"shunx_{port}.token");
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
        string rawShunX = req.Headers["X-ShunX-Token"];
        string rawPulse = req.Headers["X-Pulse-Token"];
        string provided = (!string.IsNullOrWhiteSpace(rawShunX) ? rawShunX : rawPulse ?? "").Trim().ToLowerInvariant();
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
                        await WriteJsonAsync(ctx.Response, 401, new { ok = false, error_code = "UNAUTHORIZED", error = "Token X-ShunX-Token inválido o ausente." }).ConfigureAwait(false);
                        return;
                    }

                    const int MaxBodyBytes = 4 * 1024 * 1024;
                    string path = ctx.Request.Url?.AbsolutePath?.ToLowerInvariant() ?? "/";
                    JsonObject body = new();
                    if (ctx.Request.HasEntityBody)
                    {
                        if (ctx.Request.ContentLength64 > MaxBodyBytes)
                        {
                            await WriteJsonAsync(ctx.Response, 413, new { ok = false, error_code = "PAYLOAD_TOO_LARGE", error = "El cuerpo HTTP supera el límite de 4 MB." }).ConfigureAwait(false);
                            return;
                        }
                        using var ms = new MemoryStream();
                        byte[] buf = new byte[16384];
                        int total = 0;
                        int read;
                        while ((read = await ctx.Request.InputStream.ReadAsync(buf, 0, buf.Length).ConfigureAwait(false)) > 0)
                        {
                            total += read;
                            if (total > MaxBodyBytes)
                            {
                                await WriteJsonAsync(ctx.Response, 413, new { ok = false, error_code = "PAYLOAD_TOO_LARGE", error = "El cuerpo HTTP supera el límite de 4 MB." }).ConfigureAwait(false);
                                return;
                            }
                            ms.Write(buf, 0, read);
                        }
                        string raw = Encoding.UTF8.GetString(ms.ToArray());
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
