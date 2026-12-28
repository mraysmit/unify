# Opt-in QA03 fixture. Only the Edge process with our unique test page title is eligible.
param(
    [Parameter(Mandatory)][ValidatePattern('^Unify-QA03-[a-f0-9-]{36}$')][string]$Title,
    [Parameter(Mandatory)][string]$File
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Namespace Qa03 -Name Window -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetAncestor(System.IntPtr window, uint flags);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr SendMessage(System.IntPtr window, uint message, System.IntPtr unused, string text);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr window);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetDlgItem(System.IntPtr window, int id);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr FindWindowEx(System.IntPtr parent, System.IntPtr after, string className, string title);'
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$children = [System.Windows.Automation.TreeScope]::Children
$descendants = [System.Windows.Automation.TreeScope]::Descendants
function Find-LessonControl($parent, $scope, $property, $value) {
    $filter = New-Object System.Windows.Automation.PropertyCondition($property,$value)
    return $parent.FindFirst($scope,$filter)
}
$deadline = [DateTime]::UtcNow.AddSeconds(15)
do {
    $matchesForTest = @($desktop.FindAll($children,[System.Windows.Automation.Condition]::TrueCondition) |
        Where-Object { $_.Current.Name -like "*$Title*" })
    if ($matchesForTest.Count -eq 1) {
        $edge = @(Get-Process -Id $matchesForTest[0].Current.ProcessId)
        if ($edge[0].ProcessName -ne 'msedge') { throw 'Not the test Edge process' }
        $seen = 'Located the test Edge process.'
        $owner = [IntPtr]$matchesForTest[0].Current.NativeWindowHandle
        $windows = $desktop.FindAll($children,[System.Windows.Automation.Condition]::TrueCondition)
        $dialogs = @($windows | Where-Object {
            $_.Current.ClassName -eq '#32770' -and $owner -ne [IntPtr]::Zero -and
                [Qa03.Window]::GetAncestor([IntPtr]$_.Current.NativeWindowHandle,3) -eq $owner
        })
        if (!$dialogs.Count) {
            $window = $matchesForTest[0]
            $dialogs = @(Find-LessonControl $window $descendants ([System.Windows.Automation.AutomationElement]::ClassNameProperty) '#32770')
        }
        if ($dialogs.Count -eq 1 -and $dialogs[0]) {
            $seen = 'Located the native dialog but no file control.'
            $dialog = $dialogs[0]
            $id = [System.Windows.Automation.AutomationElement]::AutomationIdProperty
            $hostControl = Find-LessonControl $dialog $descendants $id 'FileNameControlHost'
            if (!$hostControl) { $hostControl = Find-LessonControl $dialog $descendants $id '1148' }
            if ($hostControl) {
                $action = '2'
                if ($File -ne 'Cancel') {
                    $path = (Resolve-Path -LiteralPath $File).Path
                    if ($path -notmatch '\\lesson-[0-9]+\\(other|renamed|invalid|holdings)\.csv$|\\lesson-[0-9]+\\converted\.json$') {
                        throw 'Expected a generated QA03 fixture'
                    }
                    $field = Find-LessonControl $dialog $descendants $id '1148'
                    $handle = [IntPtr]$field.Current.NativeWindowHandle
                    if ($field.Current.ClassName -eq 'ComboBoxEx32' -and $handle -ne [IntPtr]::Zero) {
                        $combo = [Qa03.Window]::FindWindowEx($handle,[IntPtr]::Zero,'ComboBox',$null)
                        if ($combo -eq [IntPtr]::Zero) { throw 'Missing file name combo box' }
                        $handle = [Qa03.Window]::FindWindowEx($combo,[IntPtr]::Zero,'Edit',$null)
                    } elseif ($field.Current.ClassName -ne 'Edit') { throw 'Missing file name edit' }
                    if ($handle -eq [IntPtr]::Zero -or [Qa03.Window]::GetAncestor($handle,3) -ne $owner) {
                        throw 'The edit is outside the QA03 window.'
                    }
                    # WM_SETTEXT only on the native file-name edit in the test dialog.
                    if ([Qa03.Window]::SendMessage($handle,12,[IntPtr]::Zero,$path) -eq [IntPtr]::Zero) {
                        throw 'File name rejected by the test dialog.'
                    }
                    $action = '1'
                }
                $picker = [IntPtr]$dialog.Current.NativeWindowHandle
                $button = [Qa03.Window]::GetDlgItem($picker,[int]$action)
                if ($button -eq [IntPtr]::Zero -or [Qa03.Window]::GetAncestor($button,3) -ne $owner) {
                    throw "Cannot find button $action under the test file picker $picker."
                }
                # BM_CLICK on the dialog's own Open or Cancel button.
                [void][Qa03.Window]::SendMessage($button,245,[IntPtr]::Zero,$null)
                for ($attempt = 0; $attempt -lt 40; $attempt++) {
                    Start-Sleep -Milliseconds 100
                    if (![Qa03.Window]::IsWindowVisible($picker)) { exit 0 }

                }
                throw "The picker remained open after action $action."
            }
        }
    }
    Start-Sleep -Milliseconds 100
} while ([DateTime]::UtcNow -lt $deadline)
throw "The test Edge file dialog was not available in this Windows desktop session. $seen"
