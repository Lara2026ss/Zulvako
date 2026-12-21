using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SWF = System.Windows.Forms;

namespace ZulvakoPulseX.Overlay;

internal static class TrayKillSwitch
{
    private static readonly object Sync = new();
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(3) };

    private static Thread _uiThread;
    private static SWF.Control _marshalControl;
    private static SWF.NotifyIcon _notifyIcon;
    private static SWF.ToolStripMenuItem _toggleItem;
    private static SWF.ToolStripMenuItem _hudToggleItem;
    private static SWF.ToolStripMenuItem _soundToggleItem;
    private static SWF.ToolStripMenuItem _pulseDaemonItem;
    private static Icon _activeIcon;
    private static Icon _pausedIcon;
    private static readonly ManualResetEventSlim Ready = new(false);

    private static bool _enabled;
    private static bool _paused;
    private static string _adminUrl = "";
    private static string _adminToken = "";
    private static string _publicUrl = "";

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool DestroyIcon(IntPtr hIcon);

    public static object Configure(JsonObject body)
    {
        bool enable = body["enable"]?.GetValue<bool>() ?? true;
        bool paused = body["paused"]?.GetValue<bool>() ?? false;
        string adminUrl = (body["admin_url"]?.GetValue<string>() ?? "").Trim().TrimEnd('/');
        string adminToken = (body["admin_token"]?.GetValue<string>() ?? "").Trim();
        string publicUrl = (body["public_url"]?.GetValue<string>() ?? "").Trim();

        lock (Sync)
        {
            _enabled = enable;
            _paused = paused;
            if (!string.IsNullOrEmpty(adminUrl)) _adminUrl = adminUrl;
            if (!string.IsNullOrEmpty(adminToken)) _adminToken = adminToken;
            if (!string.IsNullOrEmpty(publicUrl)) _publicUrl = publicUrl;
        }

        if (enable) EnsureStarted();
        InvokeUi(ApplyStateOnUiThread);

        return new
        {
            ok = true,
            enabled = _enabled,
            paused = _paused,
            admin_url = _adminUrl,
        };
    }

    public static void DisposeGlobal()
    {
        SWF.Control ctrl;
        lock (Sync)
        {
            _enabled = false;
            ctrl = _marshalControl;
        }
        if (ctrl != null && !ctrl.IsDisposed && ctrl.IsHandleCreated)
        {
            try
            {
                ctrl.BeginInvoke(new Action(() =>
                {
                    CleanupUiObjects();
                    SWF.Application.ExitThread();
                }));
            }
            catch { }
        }
        if (_uiThread != null && _uiThread.IsAlive)
        {
            _uiThread.Join(600);
        }
    }

    private static void EnsureStarted()
    {
        lock (Sync)
        {
            if (_uiThread != null && _uiThread.IsAlive) return;
            Ready.Reset();
            _uiThread = new Thread(RunStaLoop) { IsBackground = true };
            _uiThread.SetApartmentState(ApartmentState.STA);
            _uiThread.Start();
        }
        Ready.Wait(1500);
    }

    private static void RunStaLoop()
    {
        try
        {
            _marshalControl = new SWF.Control();
            _ = _marshalControl.Handle;

            _activeIcon = CreateCircleIcon(Color.FromArgb(247, 168, 184));
            _pausedIcon = CreateCircleIcon(Color.FromArgb(239, 68, 68));

            var menu = new SWF.ContextMenuStrip();
            _hudToggleItem = new SWF.ToolStripMenuItem("Desactivar Pulse X HUD (Ctrl+Alt+Shift+P)");
            _hudToggleItem.Click += (_, _) => OnToggleHudClicked();
            _soundToggleItem = new SWF.ToolStripMenuItem("Sonido HUD: ON");
            _soundToggleItem.Click += (_, _) => OnToggleSoundClicked();
            _pulseDaemonItem = new SWF.ToolStripMenuItem("Desactivar / Detener Pulse X");
            _pulseDaemonItem.Click += (_, _) => OnTogglePulseDaemonClicked();

            _toggleItem = new SWF.ToolStripMenuItem("Pausar Acceso Remoto");
            _toggleItem.Click += (_, _) => OnTogglePauseClicked();
            var dashItem = new SWF.ToolStripMenuItem("Abrir Dashboard Local (/ui)");
            dashItem.Click += (_, _) => OnOpenDashboardClicked();
            var pinItem = new SWF.ToolStripMenuItem("Rotar PIN");
            pinItem.Click += (_, _) => OnRotatePinClicked();
            var hideItem = new SWF.ToolStripMenuItem("Ocultar Tray");
            hideItem.Click += (_, _) => OnHideClicked();

            menu.Items.Add(_hudToggleItem);
            menu.Items.Add(_soundToggleItem);
            menu.Items.Add(_pulseDaemonItem);
            menu.Items.Add(new SWF.ToolStripSeparator());
            menu.Items.Add(_toggleItem);
            menu.Items.Add(dashItem);
            menu.Items.Add(pinItem);
            menu.Items.Add(new SWF.ToolStripSeparator());
            menu.Items.Add(hideItem);

            _notifyIcon = new SWF.NotifyIcon
            {
                Icon = _activeIcon,
                Text = "Zulvako Remote: ACTIVO",
                ContextMenuStrip = menu,
                Visible = false,
            };

            Ready.Set();
            SWF.Application.Run();
        }
        catch
        {
            Ready.Set();
        }
        finally
        {
            CleanupUiObjects();
        }
    }

    private static void ApplyStateOnUiThread()
    {
        if (_notifyIcon == null) return;
        bool enabled;
        bool paused;
        lock (Sync)
        {
            enabled = _enabled;
            paused = _paused;
        }
        _notifyIcon.Visible = enabled;
        _notifyIcon.Icon = paused ? _pausedIcon : _activeIcon;
        _notifyIcon.Text = paused ? "Zulvako Remote: PAUSADO" : "Zulvako Remote: ACTIVO";
        if (_toggleItem != null)
        {
            _toggleItem.Text = paused ? "Reanudar Acceso Remoto" : "Pausar Acceso Remoto";
        }
        var cfg = PulseConfigManager.Load();
        if (_hudToggleItem != null)
        {
            _hudToggleItem.Text = cfg.HudEnabled
                ? $"Desactivar Pulse X HUD ({cfg.HudHotkey})"
                : $"Activar Pulse X HUD ({cfg.HudHotkey})";
        }
        if (_soundToggleItem != null)
        {
            _soundToggleItem.Text = cfg.HudSoundEnabled ? "Sonido HUD: ON (Clic para mutear)" : "Sonido HUD: OFF (Clic para activar)";
        }
        if (_pulseDaemonItem != null)
        {
            _pulseDaemonItem.Text = cfg.PulseXEnabled ? "Desactivar Pulse X Auto-Start" : "Activar Pulse X Auto-Start";
        }
    }

    public static void RefreshMenuFromConfig()
    {
        InvokeUi(ApplyStateOnUiThread);
    }

    private static void OnToggleHudClicked()
    {
        var next = PulseConfigManager.Update(new JsonObject { ["toggle"] = true });
        ZulvakoPulseX.Input.BackgroundDispatcher.GetHud().ApplyConfig(next, showFeedback: next.HudEnabled);
        ApplyStateOnUiThread();
    }

    private static void OnToggleSoundClicked()
    {
        var next = PulseConfigManager.Update(new JsonObject { ["toggle_sound"] = true });
        ZulvakoPulseX.Input.BackgroundDispatcher.GetHud().ApplyConfig(next, showFeedback: false);
        ApplyStateOnUiThread();
    }

    private static void OnTogglePulseDaemonClicked()
    {
        var next = PulseConfigManager.Update(new JsonObject { ["toggle_pulse"] = true });
        ZulvakoPulseX.Input.BackgroundDispatcher.GetHud().ApplyConfig(next, showFeedback: false);
        ApplyStateOnUiThread();
    }

    private static void InvokeUi(Action action)
    {
        var ctrl = _marshalControl;
        if (ctrl == null || ctrl.IsDisposed || !ctrl.IsHandleCreated) return;
        try { ctrl.BeginInvoke(action); } catch { }
    }

    private static void OnTogglePauseClicked()
    {
        bool nextPaused;
        string url;
        string token;
        lock (Sync)
        {
            nextPaused = !_paused;
            _paused = nextPaused;
            url = _adminUrl;
            token = _adminToken;
        }
        ApplyStateOnUiThread();
        if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(token)) return;
        string endpoint = nextPaused ? "/admin/pause" : "/admin/resume";
        _ = Task.Run(() => PostAdminAsync(url + endpoint, token));
    }

    private static void OnRotatePinClicked()
    {
        string url;
        string token;
        lock (Sync)
        {
            url = _adminUrl;
            token = _adminToken;
        }
        if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(token)) return;
        _ = Task.Run(() => PostAdminAsync(url + "/admin/rotate-pin", token));
    }

    private static void OnOpenDashboardClicked()
    {
        string url;
        lock (Sync) { url = _adminUrl; }
        if (string.IsNullOrEmpty(url)) return;
        try
        {
            Process.Start(new ProcessStartInfo(url + "/ui") { UseShellExecute = true });
        }
        catch { }
    }

    private static void OnHideClicked()
    {
        lock (Sync) { _enabled = false; }
        ApplyStateOnUiThread();
    }

    private static async Task PostAdminAsync(string fullUrl, string token)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, fullUrl);
            req.Headers.TryAddWithoutValidation("X-Zulvako-Admin-Token", token);
            req.Content = new StringContent("{}", Encoding.UTF8, "application/json");
            await Http.SendAsync(req).ConfigureAwait(false);
        }
        catch { }
    }

    private static Icon CreateCircleIcon(Color fill)
    {
        using var bmp = new Bitmap(16, 16, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using var bg = new SolidBrush(Color.FromArgb(15, 23, 42));
            g.FillEllipse(bg, 1, 1, 14, 14);
            using var dot = new SolidBrush(fill);
            g.FillEllipse(dot, 3, 3, 10, 10);
        }
        IntPtr hIcon = bmp.GetHicon();
        try
        {
            using var tmp = Icon.FromHandle(hIcon);
            return (Icon)tmp.Clone();
        }
        finally
        {
            DestroyIcon(hIcon);
        }
    }

    private static void CleanupUiObjects()
    {
        try
        {
            if (_notifyIcon != null)
            {
                _notifyIcon.Visible = false;
                _notifyIcon.Dispose();
                _notifyIcon = null;
            }
        }
        catch { }
        try { _activeIcon?.Dispose(); _activeIcon = null; } catch { }
        try { _pausedIcon?.Dispose(); _pausedIcon = null; } catch { }
        try { _marshalControl?.Dispose(); _marshalControl = null; } catch { }
    }
}
