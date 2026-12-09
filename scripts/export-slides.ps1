# Export each day's presentation to slide images for the LMS (needs Microsoft PowerPoint on Windows).
#
#   powershell -ExecutionPolicy Bypass -File scripts\export-slides.ps1
#
# Reads  7_days_Basic_Computer\Class Materials\Day N - ...\DayN_Presentation_Theory_and_Demo.pptx
# Writes backend\content\slides\basic-computer-7d\dayN\01.jpg, 02.jpg, ...
# Then run scripts\build-course-json.py so the course JSON picks up the slide counts.
param(
  [string]$CourseFolder = (Join-Path $PSScriptRoot '..\7_days_Basic_Computer'),
  [string]$OutRoot = (Join-Path $PSScriptRoot '..\backend\content\slides\basic-computer-7d'),
  [int]$Width = 1600,
  [int]$Height = 900
)
$ErrorActionPreference = 'Stop'
$decks = Get-ChildItem -Path (Join-Path $CourseFolder 'Class Materials') -Recurse -Filter 'Day*_Presentation*.pptx' | Sort-Object Name
if (-not $decks) { throw "No DayN_Presentation*.pptx files found under $CourseFolder" }

$ppt = New-Object -ComObject PowerPoint.Application
try {
  foreach ($deck in $decks) {
    if ($deck.Name -notmatch '^Day(\d+)_') { continue }
    $day = [int]$Matches[1]
    $out = Join-Path $OutRoot "day$day"
    if (Test-Path $out) { Remove-Item -Recurse -Force $out }
    New-Item -ItemType Directory -Force $out | Out-Null
    $pres = $ppt.Presentations.Open($deck.FullName, $true, $false, $false)  # read-only, no window
    try {
      for ($i = 1; $i -le $pres.Slides.Count; $i++) {
        $pres.Slides.Item($i).Export((Join-Path $out ('{0:D2}.jpg' -f $i)), 'JPG', $Width, $Height)
      }
      Write-Output ("Day {0}: {1} slides" -f $day, $pres.Slides.Count)
    } finally { $pres.Close() }
  }
} finally {
  $ppt.Quit()
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null
}
