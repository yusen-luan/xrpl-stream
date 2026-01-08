# XRPL Streaming Tests Runner
# Runs all test scripts in sequence

$ErrorActionPreference = "Continue"
$channelId = "09C705B43385B742BFCA77D6B0296586CF884828E9FEB6DAC9AC43D3E241B995"

Write-Host "=====================================" -ForegroundColor Cyan
Write-Host "XRPL Streaming Payment Tests" -ForegroundColor Cyan
Write-Host "=====================================" -ForegroundColor Cyan
Write-Host ""

# Test 2: Start Streaming (without server dependency)
Write-Host "Test 2: Checking streaming functionality..." -ForegroundColor Yellow
node test-scripts/2-start-streaming.js $channelId
Write-Host ""

# Wait a bit
Write-Host "Waiting 5 seconds for streaming to accumulate..." -ForegroundColor Gray
Start-Sleep -Seconds 5

# Test 3: Generate Claim
Write-Host "Test 3: Generating and validating claim..." -ForegroundColor Yellow
node test-scripts/3-generate-claim.js $channelId
Write-Host ""

# Test 3 again to show increase
Write-Host "Test 3 (again): Generating another claim to show increase..." -ForegroundColor Yellow
Start-Sleep -Seconds 3
node test-scripts/3-generate-claim.js $channelId
Write-Host ""

# Test 4: Finalize
Write-Host "Test 4: Finalizing stream on-chain..." -ForegroundColor Yellow
node test-scripts/4-finalize-stream.js $channelId
Write-Host ""

# Test 5: Close Channel
Write-Host "Test 5: Closing payment channel..." -ForegroundColor Yellow
node test-scripts/5-close-channel.js $channelId
Write-Host ""

Write-Host "=====================================" -ForegroundColor Green
Write-Host "All Tests Complete!" -ForegroundColor Green
Write-Host "=====================================" -ForegroundColor Green
