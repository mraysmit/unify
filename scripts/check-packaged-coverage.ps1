# Run after a full workbench verify. A targeted run may intentionally omit entire resources.
$ErrorActionPreference = 'Stop'
$report = Join-Path $PSScriptRoot '../unify-server/target/site/jacoco-aggregate/jacoco.csv'
$classes = Import-Csv -LiteralPath $report
$failures = foreach ($name in 'ConnectionResource', 'DesignResource', 'RunResource') {
    $rows = @($classes | Where-Object { $_.PACKAGE -eq 'dev.mars.unify.api' -and $_.CLASS -eq $name })
    if ($rows.Count -ne 1 -or [int]$rows[0].LINE_COVERED -le 0) {
        "$name must appear once with covered source lines"
    } else {
        Write-Host "$name covered $($rows[0].LINE_COVERED) lines, missed $($rows[0].LINE_MISSED)"
    }
}
if ($failures) { throw ($failures -join [Environment]::NewLine) }
