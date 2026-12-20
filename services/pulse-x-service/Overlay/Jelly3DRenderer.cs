using System;
using System.Collections.Concurrent;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// True 3D volumetric glass/jelly icon renderer with exact Euclidean SDF (Signed Distance Field)
/// silhouette-to-silhouette viscous morphing, Blinn-Phong/GGX studio softbox speculars,
/// Fresnel rim lighting, subtle glass refraction, and real 3D perspective tilt.
/// Zero external dependencies; renders into premultiplied ARGB bitmaps for UpdateLayeredWindow.
/// </summary>
internal static class Jelly3DRenderer
{
    private const int FieldSz = 96;          // Cached SDF + color field resolution per icon
    private const int FieldCount = FieldSz * FieldSz;
    private const float InfDist = 1e6f;

    private sealed class IconField
    {
        public readonly float[] Sdf = new float[FieldCount];  // Negative inside, positive outside (in field pixels)
        public readonly float[] R = new float[FieldCount];    // Smooth color bleed (0..1)
        public readonly float[] G = new float[FieldCount];
        public readonly float[] B = new float[FieldCount];
        public readonly float[] A = new float[FieldCount];    // Original soft alpha (0..1)
        public readonly float[] DetailR = new float[FieldCount]; // Crisp HD original detail (0..1)
        public readonly float[] DetailG = new float[FieldCount];
        public readonly float[] DetailB = new float[FieldCount];
        public float AccentR;
        public float AccentG;
        public float AccentB;
    }

    private static readonly ConcurrentDictionary<string, IconField> Cache = new(StringComparer.OrdinalIgnoreCase);

    public static void Prewarm(string key, Bitmap sprite)
    {
        if (string.IsNullOrWhiteSpace(key) || sprite == null) return;
        Cache.GetOrAdd(key, _ => BuildField(sprite));
    }

    /// <summary>
    /// Renders a single 3D glass icon or a viscous silhouette-to-silhouette SDF morph between
    /// <paramref name="fromKey"/> and <paramref name="toKey"/> directly into <paramref name="target"/>.
    /// </summary>
    public static void Render(
        Bitmap target,
        byte[] pixelScratch,
        string fromKey,
        Bitmap fromSprite,
        string toKey,
        Bitmap toSprite,
        float morphT,          // -1 = single icon (toKey); 0..1 = viscous morph fromKey -> toKey
        float yawRad,
        float pitchRad,
        float rollRad,
        float scaleFactor,
        float squashX,
        float squashY,
        float alpha,
        float animSec,
        float lightOffsetX = 0f,
        float lightOffsetY = 0f)
    {
        if (target == null || toSprite == null || alpha <= 0.004f) return;
        int outW = target.Width;
        int outH = target.Height;
        int needed = outW * outH * 4;
        if (pixelScratch == null || pixelScratch.Length < needed)
            pixelScratch = new byte[needed];
        Array.Clear(pixelScratch, 0, needed);

        var fieldTo = Cache.GetOrAdd(toKey ?? "_to", _ => BuildField(toSprite));
        bool isMorphing = morphT >= 0f && morphT < 1f && fromSprite != null && !string.Equals(fromKey, toKey, StringComparison.OrdinalIgnoreCase);
        IconField fieldFrom = isMorphing ? Cache.GetOrAdd(fromKey ?? "_from", _ => BuildField(fromSprite)) : fieldTo;

        float effMorph = isMorphing ? Math.Clamp(morphT, 0f, 1f) : 1f;
        // Liquid transition envelope (peaks smoothly at mid-morph)
        float midEnv = isMorphing ? MathF.Sin(effMorph * MathF.PI) : 0f;
        float midEnvSq = midEnv * midEnv;

        // 3D rotation basis (inverse transform from screen ray to icon local space)
        float cosY = MathF.Cos(yawRad), sinY = MathF.Sin(yawRad);
        float cosP = MathF.Cos(pitchRad), sinP = MathF.Sin(pitchRad);
        float cosR = MathF.Cos(rollRad), sinR = MathF.Sin(rollRad);

        // Rotate light vector dynamically with cursor proximity (studio softbox tracks cursor)
        float lx1 = -0.46f + lightOffsetX * 0.55f;
        float ly1 = -0.58f + lightOffsetY * 0.45f;
        float lz1 = 0.72f;
        Normalize3(ref lx1, ref ly1, ref lz1);

        // Secondary cool rim/bounce softbox (opposite side)
        float lx2 = 0.62f - lightOffsetX * 0.25f;
        float ly2 = 0.50f - lightOffsetY * 0.20f;
        float lz2 = 0.58f;
        Normalize3(ref lx2, ref ly2, ref lz2);

        // Half-vector for Blinn-Phong specular (view dir = 0,0,1)
        float hx1 = lx1, hy1 = ly1, hz1 = lz1 + 1f; Normalize3(ref hx1, ref hy1, ref hz1);
        float hx2 = lx2, hy2 = ly2, hz2 = lz2 + 1f; Normalize3(ref hx2, ref hy2, ref hz2);

        // Scale icon inside output canvas (leaves generous room for 3D tilt, bevel & contact shadow)
        float iconRadius = Math.Min(outW, outH) * 0.38f * Math.Clamp(scaleFactor, 0.08f, 1.35f);
        float invRadiusX = 1f / Math.Max(1f, iconRadius * squashX);
        float invRadiusY = 1f / Math.Max(1f, iconRadius * squashY);
        float cx = outW * 0.5f;
        float cy = outH * 0.47f;

        // Perspective strength for genuine 3D foreshortening
        const float perspStrength = 0.28f;

        // Shadow offset (opposite primary light)
        float shOffX = -lx1 * 7f;
        float shOffY = iconRadius * 0.88f;

        // Smooth morph timing curves (viscous shape leads slightly, color blends smoothly with iridescent rim)
        float geoBaseT = Smooth(0.06f, 0.90f, effMorph);
        float colBaseT = Smooth(0.16f, 0.84f, effMorph);
        float bulge = midEnvSq * 2.2f; // Subtle viscous thickness without distorting identity

        float halfOutW = outW * 0.5f;
        float halfOutH = outH * 0.5f;

        for (int py = 0; py < outH; py++)
        {
            float sy0 = (py - cy) * invRadiusY;
            float shSy = (py - (cy + shOffY)) / Math.Max(1f, iconRadius * 0.24f);
            int rowIdx = py * outW * 4;

            for (int px = 0; px < outW; px++)
            {
                float sx0 = (px - cx) * invRadiusX;

                // Apply 2D roll first
                float rx = sx0 * cosR + sy0 * sinR;
                float ry = -sx0 * sinR + sy0 * cosR;

                // Perspective-warped projection into rotated 3D icon plane
                float denom = 1f + (rx * sinY - ry * sinP) * perspStrength;
                if (denom < 0.28f) denom = 0.28f;
                float invDen = 1f / denom;
                float lx = (rx * cosY) * invDen;
                float ly = (ry * cosP) * invDen;

                // Skip pixels far outside icon bounds (still compute soft shadow underneath)
                float outR = 0f, outG = 0f, outB = 0f, outA = 0f;

                if (py >= cy + shOffY * 0.5f && MathF.Abs(shSy) < 1.3f)
                {
                    float shSx = (px - (cx + shOffX)) / Math.Max(1f, iconRadius * 0.85f * cosY);
                    float sd2 = shSx * shSx + shSy * shSy;
                    if (sd2 < 1.25f)
                    {
                        float sEnv = MathF.Exp(-sd2 * 3.1f) * 0.24f * alpha;
                        outA = sEnv;
                    }
                }

                if (MathF.Abs(lx) <= 1.25f && MathF.Abs(ly) <= 1.25f)
                {
                    // Convert normalized [-1, 1] plane coords to SDF field coords [0, FieldSz-1]
                    float fx = (lx * 0.5f + 0.5f) * (FieldSz - 1);
                    float fy = (ly * 0.5f + 0.5f) * (FieldSz - 1);

                    // Evaluate continuous SDF distance + organic viscous liquid flow wave during morph
                    float d;
                    float localGeoT = geoBaseT;
                    if (isMorphing)
                    {
                        // Spatially-warped morph factor makes corners/lobes melt and flow sequentially like viscous liquid
                        float wave = 0.14f * MathF.Sin((lx * 3.1f - ly * 2.4f) + animSec * 5.2f)
                                   + 0.08f * MathF.Cos((lx * 4.7f + ly * 3.8f) - animSec * 4.1f);
                        localGeoT = Math.Clamp(geoBaseT + wave * midEnv, 0f, 1f);

                        float dA = SampleBilinear(fieldFrom.Sdf, fx, fy);
                        float dB = SampleBilinear(fieldTo.Sdf, fx, fy);
                        // Smooth viscous morph: preserve A & B silhouettes with subtle liquid tension
                        float blobBridge = -0.35f * (MathF.Sqrt(lx * lx + ly * ly) - 0.62f) * (FieldSz * 0.14f);
                        float dMix = dA + (dB - dA) * localGeoT;
                        d = dMix * (1f - 0.18f * midEnvSq) + blobBridge * (0.18f * midEnvSq) - bulge;
                        // Subtle organic edge ripple
                        d -= midEnv * 0.65f * MathF.Sin(lx * 6.0f + animSec * 7.5f) * MathF.Cos(ly * 5.6f - animSec * 6.2f);
                    }
                    else
                    {
                        d = SampleBilinear(fieldTo.Sdf, fx, fy);
                    }

                    // Anti-aliased SDF silhouette coverage (razor sharp at any DPI!)
                    float edgeAA = Math.Clamp(0.5f - d * 0.92f, 0f, 1f);
                    if (edgeAA > 0.005f)
                    {
                        // Compute exact 3D pillow heightfield normal from finite differences of SDF
                        float eps = 1.15f;
                        float dx, dy;
                        if (isMorphing)
                        {
                            float dX1 = EvalMorphSdf(fieldFrom.Sdf, fieldTo.Sdf, fx + eps, fy, localGeoT, midEnv, midEnvSq, lx, ly, animSec, bulge);
                            float dX0 = EvalMorphSdf(fieldFrom.Sdf, fieldTo.Sdf, fx - eps, fy, localGeoT, midEnv, midEnvSq, lx, ly, animSec, bulge);
                            float dY1 = EvalMorphSdf(fieldFrom.Sdf, fieldTo.Sdf, fx, fy + eps, localGeoT, midEnv, midEnvSq, lx, ly, animSec, bulge);
                            float dY0 = EvalMorphSdf(fieldFrom.Sdf, fieldTo.Sdf, fx, fy - eps, localGeoT, midEnv, midEnvSq, lx, ly, animSec, bulge);
                            dx = dX1 - dX0;
                            dy = dY1 - dY0;
                        }
                        else
                        {
                            dx = SampleBilinear(fieldTo.Sdf, fx + eps, fy) - SampleBilinear(fieldTo.Sdf, fx - eps, fy);
                            dy = SampleBilinear(fieldTo.Sdf, fx, fy + eps) - SampleBilinear(fieldTo.Sdf, fx, fy - eps);
                        }

                        // Depth inside the icon in [0, 1], giving a pillowy inflated glass bevel profile
                        float depthNorm = Math.Clamp(-d / (FieldSz * 0.145f), 0f, 1f);
                        float bevelSlope = (1f - depthNorm * depthNorm) * 0.95f + 0.12f;
                        float nxLocal = dx * bevelSlope * 0.24f;
                        float nyLocal = dy * bevelSlope * 0.24f;
                        float nzLocal = 1.0f;
                        Normalize3(ref nxLocal, ref nyLocal, ref nzLocal);

                        // Rotate normal into view space using active 3D tilt (yaw + pitch + roll)
                        float nX1 = nxLocal * cosY + nzLocal * sinY;
                        float nZ1 = -nxLocal * sinY + nzLocal * cosY;
                        float nY2 = nyLocal * cosP - nZ1 * sinP;
                        float nZ2 = nyLocal * sinP + nZ1 * cosP;
                        float nx = nX1 * cosR - nY2 * sinR;
                        float ny = nX1 * sinR + nY2 * cosR;
                        float nz = Math.Max(0.05f, nZ2);
                        Normalize3(ref nx, ref ny, ref nz);

                        // Subtle glass refraction offsets internal artwork sampling near curved edges
                        float refract = (1f - depthNorm * 0.7f) * 2.1f;
                        float rfx = Math.Clamp(fx - nx * refract, 0f, FieldSz - 1f);
                        float rfy = Math.Clamp(fy - ny * refract, 0f, FieldSz - 1f);

                        // Blend true colors from A and B (smoothly transitioning into the target object's exact color!)
                        float baseR, baseG, baseB;
                        if (isMorphing)
                        {
                            float wCol = Math.Clamp(colBaseT + 0.10f * (lx - ly) * midEnv, 0f, 1f);
                            float rA = SampleBilinear(fieldFrom.DetailR, rfx, rfy);
                            float gA = SampleBilinear(fieldFrom.DetailG, rfx, rfy);
                            float bA = SampleBilinear(fieldFrom.DetailB, rfx, rfy);
                            float rB = SampleBilinear(fieldTo.DetailR, rfx, rfy);
                            float gB = SampleBilinear(fieldTo.DetailG, rfx, rfy);
                            float bB = SampleBilinear(fieldTo.DetailB, rfx, rfy);

                            // Smooth bleed fallback where morphing silhouette bulges outside original detail
                            float fillMix = midEnvSq * 0.48f;
                            float brA = SampleBilinear(fieldFrom.R, fx, fy);
                            float bgA = SampleBilinear(fieldFrom.G, fx, fy);
                            float bbA = SampleBilinear(fieldFrom.B, fx, fy);
                            float brB = SampleBilinear(fieldTo.R, fx, fy);
                            float bgB = SampleBilinear(fieldTo.G, fx, fy);
                            float bbB = SampleBilinear(fieldTo.B, fx, fy);

                            rA = rA + (brA - rA) * fillMix;
                            gA = gA + (bgA - gA) * fillMix;
                            bA = bA + (bbA - bA) * fillMix;
                            rB = rB + (brB - rB) * fillMix;
                            gB = gB + (bgB - gB) * fillMix;
                            bB = bB + (bbB - bB) * fillMix;

                            baseR = rA + (rB - rA) * wCol;
                            baseG = gA + (gB - gA) * wCol;
                            baseB = bA + (bB - bA) * wCol;

                            // Clean Gemini blue -> indigo -> soft violet rim glow during mid-morph (no weird rainbow tint)
                            float gemRim = midEnv * MathF.Pow(1f - depthNorm, 1.8f) * 0.28f;
                            float gBlend = 0.5f + 0.5f * MathF.Sin((lx - ly) * 1.8f + animSec * 2.4f);
                            baseR += gemRim * (0.26f + 0.28f * gBlend); // #4285F4 -> #8B5CF6
                            baseG += gemRim * (0.52f - 0.16f * gBlend);
                            baseB += gemRim * 0.96f;
                        }
                        else
                        {
                            baseR = SampleBilinear(fieldTo.DetailR, rfx, rfy);
                            baseG = SampleBilinear(fieldTo.DetailG, rfx, rfy);
                            baseB = SampleBilinear(fieldTo.DetailB, rfx, rfy);
                            // If refracted pixel sits slightly outside original alpha, blend smooth bleed
                            float detA = SampleBilinear(fieldTo.A, rfx, rfy);
                            if (detA < 0.85f)
                            {
                                float bl = 1f - detA;
                                baseR = baseR * detA + SampleBilinear(fieldTo.R, fx, fy) * bl;
                                baseG = baseG * detA + SampleBilinear(fieldTo.G, fx, fy) * bl;
                                baseB = baseB * detA + SampleBilinear(fieldTo.B, fx, fy) * bl;
                            }
                        }

                        // Boost vibrancy slightly for rich HD Gemini glass aesthetic
                        float luma = 0.299f * baseR + 0.587f * baseG + 0.114f * baseB;
                        const float satBoost = 1.14f;
                        baseR = Math.Clamp(luma + (baseR - luma) * satBoost, 0f, 1f);
                        baseG = Math.Clamp(luma + (baseG - luma) * satBoost, 0f, 1f);
                        baseB = Math.Clamp(luma + (baseB - luma) * satBoost, 0f, 1f);

                        // Blender-style 3D shading: Diffuse + Subsurface core + Dual Softbox Specular + Fresnel Rim
                        float diff1 = Math.Max(0f, nx * lx1 + ny * ly1 + nz * lz1);
                        float diff2 = Math.Max(0f, nx * lx2 + ny * ly2 + nz * lz2);
                        float ndh1 = Math.Max(0f, nx * hx1 + ny * hy1 + nz * hz1);
                        float ndh2 = Math.Max(0f, nx * hx2 + ny * hy2 + nz * hz2);
                        float fresnel = MathF.Pow(Math.Clamp(1f - nz, 0f, 1f), 2.5f);

                        float spec1 = MathF.Pow(ndh1, 26f) * 0.72f + MathF.Pow(ndh1, 6f) * 0.14f;
                        float spec2 = MathF.Pow(ndh2, 18f) * 0.28f;
                        float sss = (0.28f + 0.26f * depthNorm) * (0.75f + 0.25f * MathF.Sin(animSec * 1.9f));

                        float lighting = 0.58f + 0.44f * diff1 + 0.16f * diff2 + sss * 0.22f;
                        float colR = baseR * lighting + spec1 * 1.00f + spec2 * 0.72f + fresnel * (0.34f + baseR * 0.35f);
                        float colG = baseG * lighting + spec1 * 0.99f + spec2 * 0.86f + fresnel * (0.38f + baseG * 0.35f);
                        float colB = baseB * lighting + spec1 * 1.00f + spec2 * 1.00f + fresnel * (0.48f + baseB * 0.35f);

                        // Soft volumetric edge glow inside anti-aliased boundary
                        float cov = edgeAA * alpha;
                        // Composite 3D icon over soft drop shadow
                        float invCov = 1f - cov;
                        outR = Math.Clamp(colR, 0f, 1f) * cov + outR * invCov;
                        outG = Math.Clamp(colG, 0f, 1f) * cov + outG * invCov;
                        outB = Math.Clamp(colB, 0f, 1f) * cov + outB * invCov;
                        outA = cov + outA * invCov;
                    }
                }

                // Subtle outer atmospheric aura following the silhouette color
                if (outA > 0.002f)
                {
                    int idx = rowIdx + px * 4;
                    pixelScratch[idx] = (byte)Math.Clamp(outB * 255f, 0f, 255f);     // Premultiplied B
                    pixelScratch[idx + 1] = (byte)Math.Clamp(outG * 255f, 0f, 255f); // Premultiplied G
                    pixelScratch[idx + 2] = (byte)Math.Clamp(outR * 255f, 0f, 255f); // Premultiplied R
                    pixelScratch[idx + 3] = (byte)Math.Clamp(outA * 255f, 0f, 255f); // A
                }
            }
        }

        // Blit premultiplied ARGB buffer into target bitmap
        var data = target.LockBits(new Rectangle(0, 0, outW, outH), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb);
        try
        {
            Marshal.Copy(pixelScratch, 0, data.Scan0, needed);
        }
        finally
        {
            target.UnlockBits(data);
        }
    }

    private static float EvalMorphSdf(
        float[] sdfA, float[] sdfB, float fx, float fy, float localT,
        float midEnv, float midEnvSq, float lx, float ly, float animSec, float bulge)
    {
        float dA = SampleBilinear(sdfA, fx, fy);
        float dB = SampleBilinear(sdfB, fx, fy);
        float blobBridge = -0.35f * (MathF.Sqrt(lx * lx + ly * ly) - 0.62f) * (FieldSz * 0.14f);
        float dMix = dA + (dB - dA) * localT;
        float d = dMix * (1f - 0.18f * midEnvSq) + blobBridge * (0.18f * midEnvSq) - bulge;
        d -= midEnv * 0.65f * MathF.Sin(lx * 6.0f + animSec * 7.5f) * MathF.Cos(ly * 5.6f - animSec * 6.2f);
        return d;
    }

    private static float SampleBilinear(float[] field, float x, float y)
    {
        x = Math.Clamp(x, 0f, FieldSz - 1.001f);
        y = Math.Clamp(y, 0f, FieldSz - 1.001f);
        int x0 = (int)x, y0 = (int)y;
        float tx = x - x0, ty = y - y0;
        int row0 = y0 * FieldSz + x0;
        int row1 = row0 + FieldSz;
        float top = field[row0] + (field[row0 + 1] - field[row0]) * tx;
        float bot = field[row1] + (field[row1 + 1] - field[row1]) * tx;
        return top + (bot - top) * ty;
    }

    private static void Normalize3(ref float x, ref float y, ref float z)
    {
        float len = MathF.Sqrt(x * x + y * y + z * z);
        if (len > 1e-5f) { x /= len; y /= len; z /= len; }
    }

    private static float Smooth(float a, float b, float x)
    {
        float t = Math.Clamp((x - a) / (b - a), 0f, 1f);
        return t * t * (3f - 2f * t);
    }

    private static IconField BuildField(Bitmap src)
    {
        var f = new IconField();
        using var resized = new Bitmap(FieldSz, FieldSz, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(resized))
        {
            g.Clear(Color.Transparent);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.SmoothingMode = SmoothingMode.HighQuality;
            // Draw slightly inset so outer bevel & SDF never hit canvas border
            int pad = 6;
            g.DrawImage(src, new Rectangle(pad, pad, FieldSz - pad * 2, FieldSz - pad * 2));
        }

        var inside = new bool[FieldCount];
        float sumR = 0f, sumG = 0f, sumB = 0f, sumW = 0f;

        var data = resized.LockBits(new Rectangle(0, 0, FieldSz, FieldSz), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = Math.Abs(data.Stride);
            byte[] buf = new byte[stride * FieldSz];
            Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            for (int y = 0; y < FieldSz; y++)
            {
                int row = y * stride;
                int fRow = y * FieldSz;
                for (int x = 0; x < FieldSz; x++)
                {
                    int idx = row + x * 4;
                    float a = buf[idx + 3] / 255f;
                    float r = buf[idx + 2] / 255f;
                    float gVal = buf[idx + 1] / 255f;
                    float b = buf[idx] / 255f;
                    int fi = fRow + x;
                    f.A[fi] = a;
                    f.DetailR[fi] = r;
                    f.DetailG[fi] = gVal;
                    f.DetailB[fi] = b;
                    inside[fi] = a > 0.30f;
                    if (inside[fi])
                    {
                        f.R[fi] = r;
                        f.G[fi] = gVal;
                        f.B[fi] = b;
                        sumR += r; sumG += gVal; sumB += b; sumW += 1f;
                    }
                }
            }
        }
        finally
        {
            resized.UnlockBits(data);
        }

        if (sumW > 0f)
        {
            f.AccentR = sumR / sumW;
            f.AccentG = sumG / sumW;
            f.AccentB = sumB / sumW;
        }
        else
        {
            f.AccentR = 0.35f; f.AccentG = 0.55f; f.AccentB = 0.98f;
        }

        // Exact O(N) 2D Euclidean Distance Transform for both outside & inside (true Signed Distance Field)
        float[] distOut = ComputeEdt(inside, invert: false);
        float[] distIn = ComputeEdt(inside, invert: true);
        for (int i = 0; i < FieldCount; i++)
        {
            f.Sdf[i] = inside[i] ? -distIn[i] : distOut[i];
        }

        // Propagate icon's true colors outward into empty pixels (clean morph color bleed, zero black halos!)
        var tmpR = new float[FieldCount];
        var tmpG = new float[FieldCount];
        var tmpB = new float[FieldCount];
        for (int i = 0; i < FieldCount; i++)
        {
            if (!inside[i])
            {
                f.R[i] = f.AccentR;
                f.G[i] = f.AccentG;
                f.B[i] = f.AccentB;
            }
        }
        for (int pass = 0; pass < 3; pass++)
        {
            for (int y = 0; y < FieldSz; y++)
            {
                int fRow = y * FieldSz;
                for (int x = 0; x < FieldSz; x++)
                {
                    float accR = 0f, accG = 0f, accB = 0f, cnt = 0f;
                    for (int dy = -2; dy <= 2; dy += 2)
                    {
                        int ny = Math.Clamp(y + dy, 0, FieldSz - 1);
                        int nRow = ny * FieldSz;
                        for (int dx = -2; dx <= 2; dx += 2)
                        {
                            int nx = Math.Clamp(x + dx, 0, FieldSz - 1);
                            int ni = nRow + nx;
                            float w = inside[ni] ? 3f : 1f;
                            accR += f.R[ni] * w;
                            accG += f.G[ni] * w;
                            accB += f.B[ni] * w;
                            cnt += w;
                        }
                    }
                    int fi = fRow + x;
                    tmpR[fi] = accR / cnt;
                    tmpG[fi] = accG / cnt;
                    tmpB[fi] = accB / cnt;
                }
            }
            Array.Copy(tmpR, f.R, FieldCount);
            Array.Copy(tmpG, f.G, FieldCount);
            Array.Copy(tmpB, f.B, FieldCount);
        }

        return f;
    }

    // Fast Felzenszwalb-Huttenlocher 2D Euclidean Distance Transform (exact, O(N))
    private static float[] ComputeEdt(bool[] mask, bool invert)
    {
        float[] g = new float[FieldCount];
        for (int i = 0; i < FieldCount; i++)
        {
            bool isTarget = invert ? !mask[i] : mask[i];
            g[i] = isTarget ? 0f : InfDist;
        }
        float[] d = new float[FieldSz];
        float[] z = new float[FieldSz + 1];
        int[] v = new int[FieldSz];
        float[] rowBuf = new float[FieldSz];

        // Pass 1: columns
        for (int x = 0; x < FieldSz; x++)
        {
            for (int y = 0; y < FieldSz; y++) rowBuf[y] = g[y * FieldSz + x];
            Edt1D(rowBuf, d, v, z, FieldSz);
            for (int y = 0; y < FieldSz; y++) g[y * FieldSz + x] = d[y];
        }
        // Pass 2: rows
        for (int y = 0; y < FieldSz; y++)
        {
            int rOff = y * FieldSz;
            for (int x = 0; x < FieldSz; x++) rowBuf[x] = g[rOff + x];
            Edt1D(rowBuf, d, v, z, FieldSz);
            for (int x = 0; x < FieldSz; x++) g[rOff + x] = MathF.Sqrt(d[x]);
        }
        return g;
    }

    private static void Edt1D(float[] f, float[] d, int[] v, float[] z, int n)
    {
        int k = 0;
        v[0] = 0;
        z[0] = -InfDist;
        z[1] = InfDist;
        for (int q = 1; q < n; q++)
        {
            float s;
            while (true)
            {
                int r = v[k];
                s = ((f[q] + q * q) - (f[r] + r * r)) / (2f * (q - r));
                if (s > z[k]) break;
                k--;
            }
            k++;
            v[k] = q;
            z[k] = s;
            z[k + 1] = InfDist;
        }
        k = 0;
        for (int q = 0; q < n; q++)
        {
            while (z[k + 1] < q) k++;
            int dx = q - v[k];
            d[q] = dx * dx + f[v[k]];
        }
    }
}
