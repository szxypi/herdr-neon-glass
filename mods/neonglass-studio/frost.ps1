[CmdletBinding(PositionalBinding = $false)]
param(
  [string]$BuildHelper = "",
  [ValidateSet("single", "batch", "import")][string]$Mode = "single",
  [Parameter(Mandatory = $true)][string]$Src,
  [string]$Dst = "",
  [int]$Radius = 22,
  [int]$Grain = 7,
  [double]$FrostLift = 0.03,
  [double]$Saturate = 1.0,
  [int]$MaxOut = 1920,
  [string]$NormDst = "",
  [int]$MaxWidth = 2560,
  [string]$ThumbDst = "",
  [int]$ThumbW = 168,
  [int]$ThumbH = 112,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Specs = @()
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$code = @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

public static class HerdrFrostGlass {
  private static ImageCodecInfo _jpgCodec;

  private static ImageCodecInfo GetJpgCodec() {
    if (_jpgCodec != null) return _jpgCodec;
    foreach (var c in ImageCodecInfo.GetImageEncoders()) {
      if (c.MimeType == "image/jpeg") {
        _jpgCodec = c;
        return c;
      }
    }
    throw new InvalidOperationException("JPEG encoder not found");
  }

  private static void SaveJpegAtomic(Bitmap bmp, string dstPath, long quality) {
    string parent = Path.GetDirectoryName(dstPath);
    if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
    var jpg = GetJpgCodec();
    using (var ep = new EncoderParameters(1)) {
      ep.Param[0] = new EncoderParameter(Encoder.Quality, quality);
      string tmp = dstPath + ".tmp." + Process.GetCurrentProcess().Id + "." + Guid.NewGuid().ToString("N").Substring(0, 6);
      try {
        bmp.Save(tmp, jpg, ep);
        try {
          if (File.Exists(dstPath)) File.Delete(dstPath);
          File.Move(tmp, dstPath);
        } catch {
          if (!File.Exists(dstPath)) throw;
        }
      } finally {
        try { if (File.Exists(tmp)) File.Delete(tmp); } catch {}
      }
    }
  }

  private static void BoxBlurH(byte[] src, byte[] dst, int w, int h, int r) {
    float inv = 1f / (r + r + 1);
    Parallel.For(0, h, y => {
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
    });
  }

  private static void BoxBlurV(byte[] src, byte[] dst, int w, int h, int r) {
    float inv = 1f / (r + r + 1);
    int stride = w * 3;
    Parallel.For(0, w, x => {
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
    });
  }

  private static Bitmap ResizeRgb(Bitmap orig, int dstW, int dstH) {
    var bmp = new Bitmap(dstW, dstH, PixelFormat.Format24bppRgb);
    using (var g = Graphics.FromImage(bmp)) {
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.PixelOffsetMode = PixelOffsetMode.Half;
      using (var ia = new ImageAttributes()) {
        ia.SetWrapMode(WrapMode.TileFlipXY);
        g.DrawImage(orig, new Rectangle(0, 0, dstW, dstH), 0, 0, orig.Width, orig.Height, GraphicsUnit.Pixel, ia);
      }
    }
    return bmp;
  }

  private static void RenderThumbFromBitmap(Bitmap orig, string dstPath, int tw, int th) {
    double srcAspect = orig.Width / (double)Math.Max(1, orig.Height);
    double dstAspect = tw / (double)Math.Max(1, th);
    int sx = 0, sy = 0, sw = orig.Width, sh = orig.Height;
    if (srcAspect > dstAspect) {
      sw = Math.Max(1, (int)Math.Round(orig.Height * dstAspect));
      sx = (orig.Width - sw) / 2;
    } else if (srcAspect < dstAspect) {
      sh = Math.Max(1, (int)Math.Round(orig.Width / dstAspect));
      sy = (orig.Height - sh) / 2;
    }
    using (var thumb = new Bitmap(tw, th, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(thumb)) {
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        using (var ia = new ImageAttributes()) {
          ia.SetWrapMode(WrapMode.TileFlipXY);
          g.DrawImage(orig, new Rectangle(0, 0, tw, th), sx, sy, sw, sh, GraphicsUnit.Pixel, ia);
        }
      }
      SaveJpegAtomic(thumb, dstPath, 85L);
    }
  }

  private static void RenderFrostFromBitmap(Bitmap orig, string dstPath, int radius, int grain, double frostLift, double saturate, int maxOut) {
    int outW = Math.Min(orig.Width, maxOut > 0 ? maxOut : 1920);
    int outH = Math.Max(1, (int)Math.Round(orig.Height * (outW / (double)orig.Width)));
    // Small radii blur at output resolution so the soft level keeps fine color detail.
    int maxWork = radius <= 6 ? outW : (radius <= 12 ? 960 : 640);
    int workW = Math.Min(outW, maxWork);
    int workH = Math.Max(1, (int)Math.Round(outH * (workW / (double)outW)));
    int maxR = Math.Max(1, (Math.Min(workW, workH) - 1) / 2);
    int r = Math.Max(1, Math.Min(maxR, (int)Math.Round(radius * (workW / (double)outW))));

    using (var small = ResizeRgb(orig, workW, workH)) {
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

      Bitmap full = (workW == outW && workH == outH) ? small : ResizeRgb(small, outW, outH);
      try {
        var frect = new Rectangle(0, 0, outW, outH);
        var fbd = full.LockBits(frect, ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
        int stride = fbd.Stride;
        byte[] all = new byte[stride * outH];
        Marshal.Copy(fbd.Scan0, all, 0, all.Length);
        int lift = (int)Math.Round(frostLift * 255.0);
        float scale = (float)(1.0 - frostLift);
        bool doSat = Math.Abs(saturate - 1.0) > 0.001;
        float satF = (float)saturate;
        int grainRange = grain * 2 + 1;
        Parallel.For(0, outH, y => {
          uint seed = 2463534242u ^ (uint)((y + 1) * 2654435761u);
          int rowOff = y * stride;
          for (int x = 0; x < outW; x++) {
            seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5;
            int n = grain > 0 ? (int)(seed % (uint)grainRange) - grain : 0;
            int idx = rowOff + x * 3;
            float cb = all[idx], cg = all[idx + 1], cr = all[idx + 2];
            if (doSat) {
              float lum = 0.2126f * cr + 0.7152f * cg + 0.0722f * cb;
              cr = lum + (cr - lum) * satF;
              cg = lum + (cg - lum) * satF;
              cb = lum + (cb - lum) * satF;
            }
            int b0 = (int)(cb * scale) + lift + n;
            int g0 = (int)(cg * scale) + lift + n;
            int r0 = (int)(cr * scale) + lift + n;
            all[idx] = (byte)(b0 < 0 ? 0 : (b0 > 255 ? 255 : b0));
            all[idx + 1] = (byte)(g0 < 0 ? 0 : (g0 > 255 ? 255 : g0));
            all[idx + 2] = (byte)(r0 < 0 ? 0 : (r0 > 255 ? 255 : r0));
          }
        });
        Marshal.Copy(all, 0, fbd.Scan0, all.Length);
        full.UnlockBits(fbd);
        SaveJpegAtomic(full, dstPath, 90L);
      } finally {
        if (!ReferenceEquals(full, small)) full.Dispose();
      }
    }
  }

  private static void ExecuteSpecs(Bitmap orig, IEnumerable<string> specs) {
    var inv = CultureInfo.InvariantCulture;
    foreach (var raw in specs) {
      if (string.IsNullOrWhiteSpace(raw)) continue;
      bool force = raw.StartsWith("force:");
      string spec = force ? raw.Substring(6) : raw;
      var parts = spec.Split('|');
      if (parts.Length < 4) continue;
      string kind = parts[0];
      string dst = parts[1];
      if (!force && File.Exists(dst)) continue;
      if (kind == "thumb") {
        RenderThumbFromBitmap(orig, dst, int.Parse(parts[2], inv), int.Parse(parts[3], inv));
      } else if (kind == "frost" && parts.Length >= 6) {
        RenderFrostFromBitmap(
          orig,
          dst,
          int.Parse(parts[2], inv),
          int.Parse(parts[3], inv),
          double.Parse(parts[4], inv),
          double.Parse(parts[5], inv),
          parts.Length >= 7 ? int.Parse(parts[6], inv) : 1920
        );
      }
    }
  }

  public static int Run(string[] args) {
    if (args == null || args.Length < 2) return 2;
    var inv = CultureInfo.InvariantCulture;
    string mode = args[0];
    if (mode == "single") {
      if (args.Length < 7) return 2;
      using (var orig = new Bitmap(args[1])) {
        RenderFrostFromBitmap(
          orig,
          args[2],
          int.Parse(args[3], inv),
          int.Parse(args[4], inv),
          double.Parse(args[5], inv),
          double.Parse(args[6], inv),
          args.Length >= 8 ? int.Parse(args[7], inv) : 1920
        );
      }
      return 0;
    }
    if (mode == "batch") {
      string src = args[1];
      var pending = new List<string>();
      for (int i = 2; i < args.Length; i++) {
        string raw = args[i];
        if (string.IsNullOrWhiteSpace(raw)) continue;
        bool force = raw.StartsWith("force:");
        string spec = force ? raw.Substring(6) : raw;
        var parts = spec.Split('|');
        if (parts.Length >= 4 && (force || !File.Exists(parts[1]))) pending.Add(raw);
      }
      if (pending.Count == 0) return 0;
      using (var orig = new Bitmap(src)) {
        ExecuteSpecs(orig, pending);
      }
      return 0;
    }
    if (mode == "import") {
      if (args.Length < 7) return 2;
      string src = args[1];
      string normDst = args[2];
      int maxW = int.Parse(args[3], inv);
      string thumbDst = args[4];
      int tw = int.Parse(args[5], inv);
      int th = int.Parse(args[6], inv);
      var extra = new List<string>();
      for (int i = 7; i < args.Length; i++) extra.Add(args[i]);
      using (var orig = new Bitmap(src)) {
        int outW = Math.Min(orig.Width, Math.Max(640, maxW));
        int outH = Math.Max(1, (int)Math.Round(orig.Height * (outW / (double)orig.Width)));
        using (var norm = ResizeRgb(orig, outW, outH)) {
          SaveJpegAtomic(norm, normDst, 92L);
          RenderThumbFromBitmap(norm, thumbDst, tw, th);
          if (extra.Count > 0) ExecuteSpecs(norm, extra);
        }
      }
      return 0;
    }
    return 2;
  }

  public static int Main(string[] args) {
    try {
      return Run(args);
    } catch (Exception ex) {
      Console.Error.WriteLine(ex.Message);
      return 1;
    }
  }
}
"@

$helperArgs = @()
if ($Mode -eq "single") {
  $helperArgs = @("single", $Src, $Dst, [string]$Radius, [string]$Grain, [string]$FrostLift, [string]$Saturate, [string]$MaxOut)
} elseif ($Mode -eq "batch") {
  $helperArgs = @("batch", $Src) + $Specs
} elseif ($Mode -eq "import") {
  $helperArgs = @("import", $Src, $NormDst, [string]$MaxWidth, $ThumbDst, [string]$ThumbW, [string]$ThumbH) + $Specs
}

if ($BuildHelper) {
  $parent = Split-Path -Parent $BuildHelper
  if ($parent -and -not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  if (-not (Test-Path -LiteralPath $BuildHelper)) {
    $tmpExe = "$BuildHelper.$PID.tmp.exe"
    try {
      Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing -OutputAssembly $tmpExe -OutputType ConsoleApplication
      try {
        Move-Item -LiteralPath $tmpExe -Destination $BuildHelper -Force -ErrorAction Stop
      } catch {
        if (-not (Test-Path -LiteralPath $BuildHelper)) { throw }
      }
    } finally {
      if (Test-Path -LiteralPath $tmpExe) {
        Remove-Item -LiteralPath $tmpExe -Force -ErrorAction SilentlyContinue
      }
    }
  }
  [void][System.Reflection.Assembly]::LoadFrom($BuildHelper)
  $rc = [HerdrFrostGlass]::Run([string[]]$helperArgs)
  exit $rc
}

Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
$rc = [HerdrFrostGlass]::Run([string[]]$helperArgs)
exit $rc
