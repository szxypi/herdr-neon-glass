param(
  [Parameter(Mandatory = $true)][string]$Src,
  [Parameter(Mandatory = $true)][string]$Dst,
  [int]$Radius = 22,
  [int]$Grain = 7,
  [double]$FrostLift = 0.03,
  [double]$Saturate = 1.0
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$code = @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class HerdrFrostGlass {
  private static void BoxBlurH(byte[] src, byte[] dst, int w, int h, int r) {
    float inv = 1f / (r + r + 1);
    for (int y = 0; y < h; y++) {
      int row = y * w * 3;
      int ti = row;
      int fv0 = src[row], fv1 = src[row + 1], fv2 = src[row + 2];
      int lvIdx = row + (w - 1) * 3;
      int lv0 = src[lvIdx], lv1 = src[lvIdx + 1], lv2 = src[lvIdx + 2];
      int v0 = (r + 1) * fv0, v1 = (r + 1) * fv1, v2 = (r + 1) * fv2;
      for (int j = 0; j < r; j++) {
        int idx = row + Math.Min(j, w - 1) * 3;
        v0 += src[idx]; v1 += src[idx + 1]; v2 += src[idx + 2];
      }
      for (int j = 0; j <= r; j++) {
        int idx = row + Math.Min(r + j, w - 1) * 3;
        v0 += src[idx] - fv0; v1 += src[idx + 1] - fv1; v2 += src[idx + 2] - fv2;
        dst[ti] = (byte)(v0 * inv); dst[ti + 1] = (byte)(v1 * inv); dst[ti + 2] = (byte)(v2 * inv);
        ti += 3;
      }
      for (int j = r + 1; j < w - r; j++) {
        int rIdx = row + (j + r) * 3;
        int lIdx = row + (j - r - 1) * 3;
        v0 += src[rIdx] - src[lIdx]; v1 += src[rIdx + 1] - src[lIdx + 1]; v2 += src[rIdx + 2] - src[lIdx + 2];
        dst[ti] = (byte)(v0 * inv); dst[ti + 1] = (byte)(v1 * inv); dst[ti + 2] = (byte)(v2 * inv);
        ti += 3;
      }
      for (int j = w - r; j < w; j++) {
        int lIdx = row + Math.Max(0, j - r - 1) * 3;
        v0 += lv0 - src[lIdx]; v1 += lv1 - src[lIdx + 1]; v2 += lv2 - src[lIdx + 2];
        dst[ti] = (byte)(v0 * inv); dst[ti + 1] = (byte)(v1 * inv); dst[ti + 2] = (byte)(v2 * inv);
        ti += 3;
      }
    }
  }

  private static void BoxBlurV(byte[] src, byte[] dst, int w, int h, int r) {
    float inv = 1f / (r + r + 1);
    int stride = w * 3;
    for (int x = 0; x < w; x++) {
      int col = x * 3;
      int fv0 = src[col], fv1 = src[col + 1], fv2 = src[col + 2];
      int lvIdx = (h - 1) * stride + col;
      int lv0 = src[lvIdx], lv1 = src[lvIdx + 1], lv2 = src[lvIdx + 2];
      int v0 = (r + 1) * fv0, v1 = (r + 1) * fv1, v2 = (r + 1) * fv2;
      for (int j = 0; j < r; j++) {
        int idx = Math.Min(j, h - 1) * stride + col;
        v0 += src[idx]; v1 += src[idx + 1]; v2 += src[idx + 2];
      }
      int ti = col;
      for (int j = 0; j <= r; j++) {
        int idx = Math.Min(r + j, h - 1) * stride + col;
        v0 += src[idx] - fv0; v1 += src[idx + 1] - fv1; v2 += src[idx + 2] - fv2;
        dst[ti] = (byte)(v0 * inv); dst[ti + 1] = (byte)(v1 * inv); dst[ti + 2] = (byte)(v2 * inv);
        ti += stride;
      }
      for (int j = r + 1; j < h - r; j++) {
        int rIdx = (j + r) * stride + col;
        int lIdx = (j - r - 1) * stride + col;
        v0 += src[rIdx] - src[lIdx]; v1 += src[rIdx + 1] - src[lIdx + 1]; v2 += src[rIdx + 2] - src[lIdx + 2];
        dst[ti] = (byte)(v0 * inv); dst[ti + 1] = (byte)(v1 * inv); dst[ti + 2] = (byte)(v2 * inv);
        ti += stride;
      }
      for (int j = h - r; j < h; j++) {
        int lIdx = Math.Max(0, j - r - 1) * stride + col;
        v0 += lv0 - src[lIdx]; v1 += lv1 - src[lIdx + 1]; v2 += lv2 - src[lIdx + 2];
        dst[ti] = (byte)(v0 * inv); dst[ti + 1] = (byte)(v1 * inv); dst[ti + 2] = (byte)(v2 * inv);
        ti += stride;
      }
    }
  }

  public static void Render(string srcPath, string dstPath, int radius, int grain, double frostLift, double saturate) {
    string parent = Path.GetDirectoryName(dstPath);
    if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
    using (var orig = new Bitmap(srcPath)) {
      int outW = Math.Min(orig.Width, 1920);
      int outH = Math.Max(1, (int)Math.Round(orig.Height * (outW / (double)orig.Width)));
      int maxWork = radius <= 12 ? 960 : 640;
      int workW = Math.Min(outW, maxWork);
      int workH = Math.Max(1, (int)Math.Round(outH * (workW / (double)outW)));
      int r = Math.Max(1, (int)Math.Round(radius * (workW / (double)outW)));

      using (var small = new Bitmap(workW, workH, PixelFormat.Format24bppRgb)) {
        using (var g = Graphics.FromImage(small)) {
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.PixelOffsetMode = PixelOffsetMode.Half;
          using (var ia = new ImageAttributes()) {
            ia.SetWrapMode(WrapMode.TileFlipXY);
            g.DrawImage(orig, new Rectangle(0, 0, workW, workH), 0, 0, orig.Width, orig.Height, GraphicsUnit.Pixel, ia);
          }
        }
        var rect = new Rectangle(0, 0, workW, workH);
        var bd = small.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
        byte[] a = new byte[workW * workH * 3];
        byte[] b = new byte[workW * workH * 3];
        for (int y = 0; y < workH; y++) {
          Marshal.Copy(IntPtr.Add(bd.Scan0, y * bd.Stride), a, y * workW * 3, workW * 3);
        }
        for (int p = 0; p < 3; p++) {
          BoxBlurH(a, b, workW, workH, r);
          BoxBlurV(b, a, workW, workH, r);
        }
        for (int y = 0; y < workH; y++) {
          Marshal.Copy(a, y * workW * 3, IntPtr.Add(bd.Scan0, y * bd.Stride), workW * 3);
        }
        small.UnlockBits(bd);

        using (var full = new Bitmap(outW, outH, PixelFormat.Format24bppRgb)) {
          using (var g = Graphics.FromImage(full)) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            using (var ia = new ImageAttributes()) {
              ia.SetWrapMode(WrapMode.TileFlipXY);
              g.DrawImage(small, new Rectangle(0, 0, outW, outH), 0, 0, workW, workH, GraphicsUnit.Pixel, ia);
            }
          }
          var frect = new Rectangle(0, 0, outW, outH);
          var fbd = full.LockBits(frect, ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
          int stride = fbd.Stride;
          byte[] rowBuf = new byte[stride];
          uint seed = 2463534242u;
          int lift = (int)Math.Round(frostLift * 255.0);
          double scale = 1.0 - frostLift;
          for (int y = 0; y < outH; y++) {
            IntPtr ptr = IntPtr.Add(fbd.Scan0, y * stride);
            Marshal.Copy(ptr, rowBuf, 0, stride);
            for (int x = 0; x < outW; x++) {
              seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5;
              int n = grain > 0 ? (int)(seed % (uint)(grain * 2 + 1)) - grain : 0;
              int idx = x * 3;
              double cb = rowBuf[idx], cg = rowBuf[idx + 1], cr = rowBuf[idx + 2];
              if (Math.Abs(saturate - 1.0) > 0.001) {
                double lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
                cr = lum + (cr - lum) * saturate;
                cg = lum + (cg - lum) * saturate;
                cb = lum + (cb - lum) * saturate;
              }
              int b0 = (int)(cb * scale) + lift + n;
              int g0 = (int)(cg * scale) + lift + n;
              int r0 = (int)(cr * scale) + lift + n;
              rowBuf[idx] = (byte)(b0 < 0 ? 0 : (b0 > 255 ? 255 : b0));
              rowBuf[idx + 1] = (byte)(g0 < 0 ? 0 : (g0 > 255 ? 255 : g0));
              rowBuf[idx + 2] = (byte)(r0 < 0 ? 0 : (r0 > 255 ? 255 : r0));
            }
            Marshal.Copy(rowBuf, 0, ptr, stride);
          }
          full.UnlockBits(fbd);

          ImageCodecInfo jpg = null;
          foreach (var c in ImageCodecInfo.GetImageEncoders()) {
            if (c.MimeType == "image/jpeg") { jpg = c; break; }
          }
          var ep = new EncoderParameters(1);
          ep.Param[0] = new EncoderParameter(Encoder.Quality, 90L);
          string tmp = dstPath + ".tmp";
          full.Save(tmp, jpg, ep);
          if (File.Exists(dstPath)) File.Delete(dstPath);
          File.Move(tmp, dstPath);
        }
      }
    }
  }
}
"@

Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
[HerdrFrostGlass]::Render($Src, $Dst, $Radius, $Grain, $FrostLift, $Saturate)
