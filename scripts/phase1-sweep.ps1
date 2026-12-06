param(
  [Parameter(Mandatory = $true)]
  [string[]] $Inputs,
  [string] $ApiBase = 'http://localhost:4000'
)

$results = @()
foreach ($input in $Inputs) {
  $started = [DateTimeOffset]::UtcNow
  $body = @{ input = $input } | ConvertTo-Json
  try {
    $response = Invoke-RestMethod -Method Post -Uri "$ApiBase/v1/collections/resolve" -ContentType 'application/json' -Body $body
    $elapsed = ([DateTimeOffset]::UtcNow - $started).TotalMilliseconds
    $results += [pscustomobject]@{
      input = $input
      ok = $true
      ms = [math]::Round($elapsed)
      chain = $response.collection.chain
      contract = $response.collection.contract
      platform = $response.collection.platform
      capability = $response.capability
      stages = $response.drop.stages.Count
      cached = $response.cached
    }
  } catch {
    $elapsed = ([DateTimeOffset]::UtcNow - $started).TotalMilliseconds
    $results += [pscustomobject]@{
      input = $input
      ok = $false
      ms = [math]::Round($elapsed)
      chain = ''
      contract = ''
      platform = ''
      capability = ''
      stages = 0
      cached = $false
      error = $_.Exception.Message
    }
  }
}

$results | Format-Table -AutoSize
$failed = @($results | Where-Object { -not $_.ok })
if ($failed.Count -gt 0) { throw "$($failed.Count) collection(s) failed resolution" }

$uncached = @($results | Where-Object { -not $_.cached })
if ($uncached.Count -gt 0) {
  $sorted = @($uncached.ms | Sort-Object)
  $p95Index = [math]::Ceiling($sorted.Count * 0.95) - 1
  $p95 = $sorted[$p95Index]
  Write-Host "Uncached p95: $p95 ms (target: 4000 ms)"
  if ($p95 -ge 4000) { throw "Uncached p95 exceeded 4000 ms" }
}
