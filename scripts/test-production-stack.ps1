# Read-only check of the three working plans and their declared production dependencies.
[CmdletBinding()]
param(
    [string]$ProjectsRoot = (Join-Path $PSScriptRoot '../..'),
    [switch]$RequireManifests
)
$ErrorActionPreference = 'Stop'

$projects = @(
    @{ Name='unify'; Plan='docs/IMPLEMENTATION_PLAN.md'; Api='unify-server'; Ui='unify-ui' }
    @{ Name='unify-query-studio'; Plan='docs/IMPLEMENTATION_PLAN.md'; Api='qs-api'; Ui='qs-ui' }
    @{ Name='annper'; Plan='docs/IMPLEMENTATION_PLAN.md'; Api='server/host'; Ui='ui' }
)

function Read-ProductionBaseline([string]$File) {
    $source = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $File).Path).Replace("`r`n", "`n")
    $sections = [regex]::Matches($source, '(?ms)^### Shared production baseline\b.*?(?=^#{1,3} |\z)')
    if ($sections.Count -ne 1) { throw "Expected one shared baseline in $File" }
    return $sections[0].Value.TrimEnd()
}

$expected = $null
foreach ($project in $projects) {
    $project.Root = Join-Path $ProjectsRoot $project.Name
    $baseline = Read-ProductionBaseline (Join-Path $project.Root $project.Plan)
    if ($null -eq $expected) { $expected = $baseline }
    if ($expected -cne $baseline) { throw "Production plan differs in $($project.Name)" }
}
Write-Output 'Plans agree on the shared production baseline.'

$gaps = [Collections.Generic.List[string]]::new()
$versions = @{}
function Compare-StackVersion([string]$Product, [string]$Package, [string]$Version) {
    if ($Version -notmatch '^\d+\.\d+\.\d+([-+][\w.-]+)?$') {
        $gaps.Add("$Product needs an exact version for $Package (found '$Version')")
    } elseif (!$versions.ContainsKey($Package)) {
        $versions[$Package] = $Version
    } elseif ($versions[$Package] -cne $Version) {
        $gaps.Add("$Product declares $Package $Version, expected $($versions[$Package])")
    }
}

$packages = @(
    'react', 'react-dom', 'react-router-dom', 'typescript', 'vite', 'antd', '@ant-design/icons',
    '@reduxjs/toolkit', 'react-redux', 'zustand', 'zod', 'openapi-typescript',
    'eslint', 'vitest', '@testing-library/react', 'axe-core'
)
$extensions = @('quarkus-rest-jackson','quarkus-oidc','quarkus-smallrye-openapi','quarkus-smallrye-health')
foreach ($project in $projects) {
    $name = $project.Name
    $rootPom = Join-Path $project.Root 'pom.xml'
    $apiPom = Join-Path $project.Root "$($project.Api)/pom.xml"
    $uiPackage = Join-Path $project.Root "$($project.Ui)/package.json"
    if (Test-Path -LiteralPath $rootPom) {
        $pom = ([xml](Get-Content -LiteralPath $rootPom -Raw)).project
        $properties = $pom.properties
        $release = $properties.'maven.compiler.release'
        if ($release -ne '25' -or $properties.'maven.compiler.source' -or $properties.'maven.compiler.target' -or
            $pom.SelectSingleNode("//*[local-name()='plugin'][*[local-name()='artifactId']='maven-compiler-plugin']//*[local-name()='source' or local-name()='target']")) {
            $gaps.Add("$name needs one maven.compiler.release of 25 without source/target overrides")
        }
        if (Test-Path -LiteralPath $apiPom) {
            $api = ([xml](Get-Content -LiteralPath $apiPom -Raw)).project
            $bom = @($api.dependencyManagement.dependencies.dependency) + @($pom.dependencyManagement.dependencies.dependency)
            $platform = $bom | Where-Object { $_.artifactId -eq 'quarkus-bom' } | Select-Object -First 1
            $version = $platform.version
            if ($version -eq '${quarkus.version}') { $version = $properties.'quarkus.version' }
            Compare-StackVersion $name 'quarkus-bom' $version
            $declared = @($api.dependencies.dependency.artifactId)
            $apiModule = Join-Path $project.Root 'unify-api/pom.xml'
            if (Test-Path -LiteralPath $apiModule) {
                $declared += ([xml](Get-Content -LiteralPath $apiModule -Raw)).project.dependencies.dependency.artifactId
            }
            $missing = $extensions | Where-Object { $_ -notin $declared }
            if ($missing) { $gaps.Add("$name missing direct extensions $($missing -join ', ')") }
        } else { $gaps.Add("$name missing $($project.Api)/pom.xml") }
    } else { $gaps.Add("$name missing production Maven reactor") }

    if (!(Test-Path -LiteralPath $uiPackage)) {
        $gaps.Add("$name missing $($project.Ui)/package.json")
        continue
    }
    $ui = Get-Content -LiteralPath $uiPackage -Raw | ConvertFrom-Json
    $missing = foreach ($package in $packages) {
        $version = $ui.dependencies.$package
        if (!$version) { $version = $ui.devDependencies.$package }
        if (!$version) { $package } else { Compare-StackVersion $name $package $version }
    }
    if ($missing) { $gaps.Add("$name missing UI declarations $($missing -join ', ')") }
}
if ($gaps.Count) {
    $gaps | ForEach-Object { Write-Output "GAP  $_" }
    if ($RequireManifests) { throw 'Production manifests have not converged.' }
} else {
    Write-Output 'Tracked declarations agree. Verify resolved dependencies and product journeys separately.'
}
