/**
 * Fund Wallet Helper
 * Automatically requests testnet XRP from the faucet
 */

const xrpl = require('xrpl');
require('dotenv').config();

async function fundWallet() {
  console.log('💰 Funding Wallet from Testnet Faucet\n');
  
  const senderSeed = process.env.SENDER_WALLET_SEED;
  
  if (!senderSeed) {
    console.error('❌ SENDER_WALLET_SEED not found in .env');
    process.exit(1);
  }
  
  try {
    const wallet = xrpl.Wallet.fromSeed(senderSeed);
    console.log(`📋 Wallet Address: ${wallet.address}`);
    console.log('🔄 Requesting 1000 XRP from testnet faucet...\n');
    
    const client = new xrpl.Client('wss://s.altnet.rippletest.net:51233');
    await client.connect();
    
    // Fund the wallet using the faucet
    await client.fundWallet(wallet);
    
    console.log('✅ Wallet funded successfully!');
    
    // Check new balance
    const response = await client.request({
      command: 'account_info',
      account: wallet.address,
      ledger_index: 'validated'
    });
    
    const balance = parseInt(response.result.account_data.Balance) / 1000000;
    console.log(`💵 New Balance: ${balance} XRP\n`);
    
    await client.disconnect();
    
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

fundWallet();
