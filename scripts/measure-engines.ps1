# Windows qualification. Run after mvn verify with JDK 25. A directory identifies one campaign.
param([string]$Output = 'target/qualification', [ValidateRange(1,16)][int]$Parallelism = 5,
    [string]$Baseline = 'data/qualification/windows-11-jdk25.json',
    [string]$Version = (Get-Date -Format 'yyyy.MM.dd'))
$ErrorActionPreference = 'Stop'
$work = (New-Item -ItemType Directory -Force $Output).FullName
$report = Get-ChildItem unify-server/target/surefire-reports -Filter 'TEST-*.xml' | Select-Object -First 1
$cp = (([xml](Get-Content $report.FullName -Raw)).testsuite.properties.property | Where-Object name -eq 'java.class.path').value
if (!$cp) {throw 'Run Maven server tests first'}
# Freeze project binaries so a later Maven build cannot change the running campaign.
if (!(Test-Path -LiteralPath "$work/cp.txt")) {
    $entries = foreach ($entry in $cp.Split(';')) {
        if ($entry.StartsWith((Get-Location).Path + '\') -and $entry.Contains('\target\')) {
            $dest = Join-Path $work (Split-Path $entry -Leaf)
            Copy-Item -LiteralPath $entry -Destination $dest -Recurse
            $dest
        } else { $entry }
    }
    [IO.File]::WriteAllText("$work/cp.txt",'-cp "'+(($entries -join ';').Replace('\','/'))+'"')
}
$runner = 'dev.mars.unify.server.EngineMatrix'
$java = (Get-Command java.exe).Source
& $java "@$work/cp.txt" $runner $work prepare
if ($LASTEXITCODE) {throw 'Fixture creation failed'}
$cases = foreach ($size in 1000,10000,100000,1000000,10000000) {
    foreach ($round in 1..5) {
        foreach ($shape in 'SCAN','SORT','JOIN','AGGREGATE','JOIN_AGGREGATE','MULTI_JOIN') {
            foreach ($budget in 'DEFAULT','CONSTRAINED') {
                foreach ($engine in 'sqlite','duckdb') {
                    $key = "$shape-$size-$budget-$engine-$round"
                    if (!(Test-Path "$work/$key.json")) {
                        [pscustomobject]@{ Key=$key; Shape=$shape; Size=$size; Budget=$budget; Engine=$engine }
                    }
                }
            }
        }
    }
}
$cases | ForEach-Object -ThrottleLimit $Parallelism -Parallel {
    $ErrorActionPreference='Stop'
    $case = $_
    $dir = $using:work
    $job = [Diagnostics.Process]::new()
    $job.StartInfo.FileName = $using:java
    $job.StartInfo.UseShellExecute = $false
    $job.StartInfo.CreateNoWindow = $true
    $job.StartInfo.RedirectStandardInput = $true
    $job.StartInfo.RedirectStandardOutput = $true
    $job.StartInfo.RedirectStandardError = $true
    $lib = (New-Item -ItemType Directory -Force "$dir/lib-$($case.Key)").FullName
    foreach ($arg in @("-Dorg.sqlite.tmpdir=$lib",'-XX:ActiveProcessorCount=2','-Xmx384m','--enable-native-access=ALL-UNNAMED',
        '-Djava.util.logging.manager=org.jboss.logmanager.LogManager',"@$dir/cp.txt",$using:runner,$dir,
        $case.Engine,$case.Shape,$case.Size,$case.Budget,'measure')) { $job.StartInfo.ArgumentList.Add($arg) }
    try {
        $null=$job.Start()
        $stderr=$job.StandardError.ReadToEndAsync()
        if ($job.StandardOutput.ReadLine() -ne 'READY') {throw "No baseline for $($case.Key)"}
        $base=$job.PeakWorkingSet64
        $measurements = foreach ($state in 'COLD','WARM') {
            $job.StandardInput.Write('x')
            $job.StandardInput.Flush()
            $line=$job.StandardOutput.ReadLine()
            if ($null -eq $line) {throw "$($case.Key) exited: $($stderr.Result)"}
            if (!$line -or !$line.StartsWith("$state ")) {throw "$($case.Key) $state failed: $line"}
            $job.Refresh()
            $raw=$line.Substring(5) | ConvertFrom-Json
            $raw.nativeBytes=$job.PeakWorkingSet64-$base
            $raw
        }
        $job.StandardInput.Close()
        $job.WaitForExit()
        if ($job.ExitCode) {throw "Failed $($case.Key)"}
        $tmp="$dir/$($case.Key).tmp"
        $measurements | ConvertTo-Json | Set-Content -LiteralPath $tmp
        Move-Item -LiteralPath $tmp -Destination "$dir/$($case.Key).json"
        $case.Key
    } finally {
        if (!$job.HasExited) { $job.StandardInput.Close() }
        $job.Dispose()
    }
}
& $java "@$work/cp.txt" $runner $work profile $Version
if ($LASTEXITCODE) {throw 'Incomplete or inconsistent matrix. Inspect the failed cases before resuming.'}
& $java "@$work/cp.txt" $runner $work compare $Baseline
if ($LASTEXITCODE) {throw "Release blocked. Review the candidate in $work/profile.json against $Baseline."}
