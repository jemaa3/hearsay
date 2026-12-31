# Makes the acted sample call with the voices built into Windows. Nobody real was recorded.
Add-Type -AssemblyName System.Speech
$lines = @(
  @(1,'Before I sign, can I check a few things with you?'),
  @(0,'Of course. The rent is twelve hundred dollars a month, and it stays there for the whole year.'),
  @(1,'And the deposit?'),
  @(0,"You'll get your full deposit back when you leave."),
  @(1,'I have a small dog. Is that okay?'),
  @(0,"A small dog is fine, don't worry about it."),
  @(1,'What if I need to move out early?'),
  @(0,"Just give me thirty days' notice and you can go."),
  @(1,'And the broken bedroom window?'),
  @(0,"I'll have that window fixed before you move in.")
)
$out = Join-Path $PSScriptRoot '..\sample\parts'
New-Item -ItemType Directory -Force $out | Out-Null
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
$meta = @()
for ($i=0; $i -lt $lines.Count; $i++) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  if ($lines[$i][0] -eq 0) { $s.SelectVoice('Microsoft David Desktop') } else { $s.SelectVoice('Microsoft Zira Desktop') }
  $s.SetOutputToWaveFile((Join-Path $out "$i.wav"), $fmt); $s.Speak($lines[$i][1]); $s.Dispose()
  $meta += @{ speaker = $lines[$i][0]; text = $lines[$i][1] }
}
[IO.File]::WriteAllText((Join-Path $out 'lines.json'), ($meta | ConvertTo-Json))
