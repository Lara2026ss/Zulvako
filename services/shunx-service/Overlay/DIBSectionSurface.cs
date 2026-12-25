using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;

namespace SakiroShunX.Overlay;

/// <summary>
/// Persistent 32bpp premultiplied ARGB Win32 DIBSection surface with cached MemoryDC and Graphics.
/// Zero Bitmap.GetHbitmap() allocations per frame at 75 FPS.
/// </summary>
internal sealed class DIBSectionSurface : IDisposable
{
    private const int BiRgb = 0;
    private const int DibRgbColors = 0;
    private const byte AcSrcOver = 0x00;
    private const byte AcSrcAlpha = 0x01;
    private const uint UlwAlpha = 0x00000002;

    private IntPtr _memDc;
    private IntPtr _hBmp;
    private IntPtr _oldBmp;
    private IntPtr _bits;
    private Graphics _graphics;
    private int _width;
    private int _height;
    private bool _disposed;

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth, biHeight;
        public ushort biPlanes, biBitCount;
        public uint biCompression, biSizeImage;
        public int biXPelsPerMeter, biYPelsPerMeter;
        public uint biClrUsed, biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct SIZE { public int cx, cy; }

    [StructLayout(LayoutKind.Sequential)]
    private struct BLENDFUNCTION { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }

    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    private static extern IntPtr SelectObject(IntPtr hdc, IntPtr h);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr ho);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateDIBSection(IntPtr hdc, ref BITMAPINFOHEADER pbmi, uint iUsage, out IntPtr ppvBits, IntPtr hSection, uint dwOffset);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UpdateLayeredWindow(IntPtr hWnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize, IntPtr hdcSrc, ref POINT pptSrc, uint crKey, ref BLENDFUNCTION pblend, uint dwFlags);

    public int Width => _width;
    public int Height => _height;

    public Graphics BeginFrame(int widthPx, int heightPx)
    {
        if (_disposed) throw new ObjectDisposedException(nameof(DIBSectionSurface));
        EnsureSize(Math.Max(1, widthPx), Math.Max(1, heightPx));
        _graphics.Clear(Color.Transparent);
        return _graphics;
    }

    public void Present(IntPtr hwnd, int x, int y, byte masterAlpha = 255)
    {
        if (_disposed || hwnd == IntPtr.Zero || _memDc == IntPtr.Zero) return;
        IntPtr screenDc = GetDC(IntPtr.Zero);
        if (screenDc == IntPtr.Zero) return;
        try
        {
            var ptDst = new POINT { X = x, Y = y };
            var sz = new SIZE { cx = _width, cy = _height };
            var ptSrc = new POINT { X = 0, Y = 0 };
            var blend = new BLENDFUNCTION
            {
                BlendOp = AcSrcOver,
                BlendFlags = 0,
                SourceConstantAlpha = masterAlpha,
                AlphaFormat = AcSrcAlpha,
            };
            UpdateLayeredWindow(hwnd, screenDc, ref ptDst, ref sz, _memDc, ref ptSrc, 0, ref blend, UlwAlpha);
        }
        finally
        {
            ReleaseDC(IntPtr.Zero, screenDc);
        }
    }

    private void EnsureSize(int widthPx, int heightPx)
    {
        if (_memDc != IntPtr.Zero && _width == widthPx && _height == heightPx && _graphics != null)
            return;

        ReleaseSurface();

        IntPtr screenDc = GetDC(IntPtr.Zero);
        try
        {
            _memDc = CreateCompatibleDC(screenDc);
            var bmi = new BITMAPINFOHEADER
            {
                biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(),
                biWidth = widthPx,
                biHeight = -heightPx, // top-down DIB
                biPlanes = 1,
                biBitCount = 32,
                biCompression = BiRgb,
                biSizeImage = (uint)(widthPx * heightPx * 4),
            };
            _hBmp = CreateDIBSection(_memDc, ref bmi, DibRgbColors, out _bits, IntPtr.Zero, 0);
            if (_hBmp == IntPtr.Zero)
            {
                ReleaseSurface();
                throw new InvalidOperationException("CreateDIBSection failed.");
            }
            _oldBmp = SelectObject(_memDc, _hBmp);
            _graphics = Graphics.FromHdc(_memDc);
            _graphics.SmoothingMode = SmoothingMode.AntiAlias;
            _graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            _graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            _graphics.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            _width = widthPx;
            _height = heightPx;
        }
        finally
        {
            if (screenDc != IntPtr.Zero) ReleaseDC(IntPtr.Zero, screenDc);
        }
    }

    private void ReleaseSurface()
    {
        try { _graphics?.Dispose(); } catch { }
        _graphics = null;
        if (_memDc != IntPtr.Zero && _oldBmp != IntPtr.Zero)
        {
            try { SelectObject(_memDc, _oldBmp); } catch { }
            _oldBmp = IntPtr.Zero;
        }
        if (_hBmp != IntPtr.Zero)
        {
            try { DeleteObject(_hBmp); } catch { }
            _hBmp = IntPtr.Zero;
        }
        if (_memDc != IntPtr.Zero)
        {
            try { DeleteDC(_memDc); } catch { }
            _memDc = IntPtr.Zero;
        }
        _bits = IntPtr.Zero;
        _width = 0;
        _height = 0;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        ReleaseSurface();
    }
}
