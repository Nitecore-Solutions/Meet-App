Add-Type -AssemblyName System.Drawing
$srcPath = "F:\Company-Nitecore\Meet-app\mobile\assets\icon.png"
$outDir = "F:\Company-Nitecore\Meet-app\play-store-assets"
$src = [System.Drawing.Image]::FromFile($srcPath)

$icon = New-Object System.Drawing.Bitmap 512,512
$g1 = [System.Drawing.Graphics]::FromImage($icon)
$g1.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g1.DrawImage($src, 0, 0, 512, 512)
$icon.Save("$outDir\app-icon-512.png", [System.Drawing.Imaging.ImageFormat]::Png)
$g1.Dispose(); $icon.Dispose()

$feature = New-Object System.Drawing.Bitmap 1024,500
$g2 = [System.Drawing.Graphics]::FromImage($feature)
$g2.Clear([System.Drawing.Color]::FromArgb(42,10,58))
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.DrawImage($src, 56, 70, 360, 360)
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
$font1 = New-Object System.Drawing.Font("Arial", 54, [System.Drawing.FontStyle]::Bold)
$font2 = New-Object System.Drawing.Font("Arial", 28, [System.Drawing.FontStyle]::Regular)
$g2.DrawString("PagalPagal", $font1, $brush, 470, 160)
$g2.DrawString("Meet. Match. Chat.", $font2, $brush, 470, 240)
$feature.Save("$outDir\feature-graphic-1024x500.png", [System.Drawing.Imaging.ImageFormat]::Png)
$g2.Dispose(); $font1.Dispose(); $font2.Dispose(); $brush.Dispose(); $feature.Dispose(); $src.Dispose()
Get-ChildItem $outDir -Filter *.png | Select-Object Name,Length,FullName
