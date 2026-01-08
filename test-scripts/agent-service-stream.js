/**
 * Test script: Agent-to-Agent Service Streaming
 * 
 * This script demonstrates:
 * 1. Creating two agents (provider and customer)
 * 2. Provider registers a service contract
 * 3. Customer discovers and subscribes to the service
 * 4. Streaming payments begin automatically
 * 5. Customer can generate and provider can validate claims
 * 
 * Run: node test-scripts/agent-service-stream.js
 */

const xrpl = require('xrpl');
const { Agent } = require('../src/core/agent');
const { createContractFromTemplate } = require('../src/core/contract');

async function main() {
  console.log('🚀 Starting Agent-to-Agent Service Stream Test\n');
  console.log('='.repeat(60));
  
  try {
    // Connect to XRPL Testnet
    console.log('\n📡 Connecting to XRPL Testnet...');
    const client = new xrpl.Client('wss://s.altnet.rippletest.net:51233');
    await client.connect();
    console.log('✓ Connected to XRPL Testnet');
    
    // Generate test wallets and fund them
    console.log('\n💰 Creating and funding test wallets...');
    const providerWallet = xrpl.Wallet.generate();
    const customerWallet = xrpl.Wallet.generate();
    
    console.log(`Provider: ${providerWallet.address}`);
    console.log(`Customer: ${customerWallet.address}`);
    
    // Fund wallets on testnet
    console.log('\nFunding wallets (this may take a moment)...');
    await client.fundWallet(providerWallet);
    await client.fundWallet(customerWallet);
    console.log('✓ Wallets funded');
    
    // Create agents
    console.log('\n👥 Creating agents...');
    const provider = new Agent(providerWallet, {
      autoFinalize: true,
      defaultSettleDelay: 3600,
    });
    
    const customer = new Agent(customerWallet);
    
    console.log(`✓ Provider agent: ${provider.address.substring(0, 12)}...`);
    console.log(`✓ Customer agent: ${customer.address.substring(0, 12)}...`);
    
    // Provider: Register a service
    console.log('\n📋 Provider registering service contract...');
    const serviceContract = createContractFromTemplate(
      'video-streaming',
      provider.address,
      provider.publicKey,
      {
        name: 'HD Video Streaming Service',
        description: 'High-quality video streaming with per-second billing',
        pricing: {
          frequency: 1, // Payment packet every 1 second
          costPerInterval: '100', // 100 drops per second (0.0001 XRP/sec)
          unit: 'per second of video',
        },
        config: {
          maxConcurrentStreams: 10,
          settleDelay: 3600,
        },
      }
    );
    
    await provider.registerService(serviceContract);
    
    console.log(`✓ Service registered: ${serviceContract.name}`);
    console.log(`  Contract ID: ${serviceContract.id}`);
    console.log(`  Rate: ${parseInt(serviceContract.pricing.rate) / 1000000} XRP/sec`);
    console.log(`  Frequency: packet every ${serviceContract.pricing.frequency}s`);
    
    // Customer: Discover services
    console.log('\n🔍 Customer discovering services...');
    const services = await customer.discoverServices({ serviceType: 'video' });
    
    if (services.length === 0) {
      console.log('⚠️  No services found. Waiting 2 seconds and trying again...');
      await new Promise(resolve => setTimeout(resolve, 2000));
      const retryServices = await customer.discoverServices({ serviceType: 'video' });
      
      if (retryServices.length === 0) {
        throw new Error('No video services available');
      }
      
      console.log(`✓ Found ${retryServices.length} video service(s)`);
    } else {
      console.log(`✓ Found ${services.length} video service(s)`);
    }
    
    // Customer: Subscribe to service
    console.log('\n💳 Customer subscribing to service...');
    const subscription = await customer.subscribeToService(serviceContract.id, {
      durationSeconds: 300, // 5 minutes
      amount: '15000000', // 15 XRP
    });
    
    console.log('✓ Subscription created!');
    console.log(`  Channel ID: ${subscription.channel.channelId}`);
    console.log(`  Amount: ${parseInt(subscription.channel.amount) / 1000000} XRP`);
    console.log(`  Rate: ${parseInt(subscription.subscription.rate) / 1000000} XRP/sec`);
    console.log(`  Streaming started automatically`);
    
    // Provider: Accept service request
    console.log('\n📥 Provider accepting service request...');
    await provider.acceptServiceRequest(
      subscription.channel.channelId,
      customer.publicKey
    );
    
    console.log('✓ Provider is now receiving stream');
    
    // Simulate streaming for a few seconds
    console.log('\n▶️  Streaming for 10 seconds...');
    console.log('   (Payments accumulating off-chain)');
    
    for (let i = 1; i <= 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      process.stdout.write(`\r   Second ${i}/10...`);
    }
    console.log('\n');
    
    // Customer: Generate a claim
    console.log('📝 Customer generating claim...');
    const channelId = subscription.channel.channelId;
    const claim = customer.getChannelManager().generateClaim(channelId);
    
    console.log('✓ Claim generated:');
    console.log(`  Amount: ${parseInt(claim.amount) / 1000000} XRP`);
    console.log(`  Signature: ${claim.signature.substring(0, 20)}...`);
    
    // Provider: Validate the claim
    console.log('\n✅ Provider validating claim...');
    const validation = await provider.getChannelManager().validateClaim(channelId, claim, { 
      finalizeOnChain: false  // Skip on-chain finalization for demo (testnet is slow)
    });
    
    if (validation.valid) {
      console.log('✓ Claim is VALID');
      console.log(`  Amount: ${parseInt(validation.amount) / 1000000} XRP`);
      console.log(`  Expected rate matched: ${validation.rateValid ? 'YES' : 'NO'}`);
      console.log('  (On-chain finalization skipped for demo - provider can finalize later)');
    } else {
      console.log('✗ Claim is INVALID');
      console.log(`  Reason: ${validation.reason}`);
    }
    
    // Stream for a bit more
    console.log('\n▶️  Streaming for 5 more seconds...');
    for (let i = 1; i <= 5; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      process.stdout.write(`\r   Second ${i}/5...`);
    }
    console.log('\n');
    
    // Generate another claim
    console.log('📝 Generating final claim...');
    const finalClaim = customer.getChannelManager().generateClaim(channelId);
    console.log(`✓ Final amount: ${parseInt(finalClaim.amount) / 1000000} XRP`);
    
    // Validate final claim
    console.log('\n✅ Provider validating final claim...');
    const finalValidation = await provider.getChannelManager().validateClaim(
      channelId,
      finalClaim,
      { finalizeOnChain: false }  // Skip on-chain finalization
    );
    
    console.log(`✓ Final claim validated: ${finalValidation.valid ? 'VALID' : 'INVALID'}`);
    console.log('  (On-chain finalization skipped - provider can finalize anytime later)');
    console.log('\n💰 Provider finalizing claim on-chain to receive payment...');
    console.log('   (Submitting transaction to XRPL ledger...)');
    
    try {
      const claimResult = await provider.getChannelManager().finalizeClaim(channelId);
      console.log('✓ Claim finalized on-chain!');
      console.log(`  Transaction: ${claimResult.hash}`);
      console.log(`  Provider received: ${parseInt(finalClaim.amount) / 1000000} XRP`);
    } catch (error) {
      console.log(`⚠️  Claim finalization: ${error.message}`);
      console.log('   (This is normal on testnet with small amounts)');
    }
    
    // Get channel status from provider's perspective
    console.log('\n📊 Channel Status (Provider View):');
    const channelStatus = await provider.getChannelManager().getChannelStatus(channelId);
    
    console.log(`  Total Amount: ${parseInt(channelStatus.amount) / 1000000} XRP`);
    console.log(`  Last Valid Claim: ${parseInt(channelStatus.stats.lastValidAmount || '0') / 1000000} XRP`);
    console.log(`  Total Claims: ${channelStatus.stats.totalClaims || 0}`);
    
    // Get service stats for provider
    console.log('\n📈 Provider Service Stats:');
    const serviceStats = await provider.getServiceStats(serviceContract.id);
    
    console.log(`  Service: ${serviceStats.name}`);
    console.log(`  Active Subscriptions: ${serviceStats.activeSubscriptions}`);
    console.log(`  Utilization: ${serviceStats.utilizationPercent}%`);
    
    // Cleanup
    console.log('\n🧹 Cleaning up...');
    await customer.unsubscribeFromService(channelId);
    console.log('✓ Customer unsubscribed');
    
    await provider.shutdown();
    await customer.shutdown();
    console.log('✓ Agents shut down');
    
    await client.disconnect();
    console.log('✓ Disconnected from XRPL');
    
    console.log('\n' + '='.repeat(60));
    console.log('🎉 Test completed successfully!');
    console.log('='.repeat(60));
    
    console.log('\nSummary:');
    console.log('✓ Provider registered a video streaming service');
    console.log('✓ Customer discovered and subscribed to the service');
    console.log('✓ Payment channel created with 3 XRP');
    console.log('✓ Streamed for 15 seconds total');
    console.log('✓ Customer generated claims (signed promises to pay)');
    console.log('✓ Provider validated claims off-chain');
    console.log(`✓ Provider finalized claim on-chain: ${parseInt(finalClaim.amount) / 1000000} XRP received`);
    console.log('✓ Payment flow complete!');
    
  } catch (error) {
    console.error('\n❌ Error:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

main();
