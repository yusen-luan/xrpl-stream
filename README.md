# XRPL Streaming Payments

A general-purpose streaming payment system built on the XRP Ledger (XRPL) using payment channels. This system enables real-time, off-chain micro-payments with zero transaction fees until finalization.

## 🌟 Features

- **Zero-Fee Streaming**: Off-chain payment streams with no transaction fees
- **Real-Time Payments**: Micropayments per second using cryptographic signatures
- **Secure**: Built on XRPL's payment channel technology
- **Agent-Based Architecture**: High-level agents that can send and receive simultaneously
- **Service Contracts**: Built-in marketplace for service discovery and automatic subscriptions
- **Auto-Reconnect**: Resilient connection management with automatic reconnection
- **RESTful API**: Easy-to-use HTTP endpoints for integration
- **Flexible Rates**: Configurable payment rates and streaming durations
- **Persistent Storage**: Supabase PostgreSQL for reliable data management
- **Scalable**: Cloud database with automatic backups and replication
- **Event-Driven**: Real-time event notifications for monitoring and integration

## 📁 Project Structure

```
xrpl-streaming-payments/
├── contracts/              # On-chain XRPL transaction management
│   ├── createChannel.js   # Create payment channels
│   ├── fundChannel.js     # Add funds to existing channels
│   └── claimChannel.js    # Finalize and close channels
├── src/
│   ├── core/              # Streaming engine
│   │   ├── agent.js       # High-level agent (sender/receiver)
│   │   ├── contract.js    # Service contracts & marketplace
│   │   ├── signer.js      # Off-chain claim signing (sender)
│   │   ├── validator.js   # Claim validation (receiver)
│   │   └── channelStore.js # Supabase PostgreSQL storage
│   ├── api/
│   │   ├── streamRoutes.js # API endpoints
│   │   └── middleware.js   # Auth and validation
│   └── utils/
│       ├── xrplClient.js   # XRPL connection manager
│       └── converters.js   # XRP/drops conversion utilities
├── public/                 # Frontend assets
├── config.js              # Configuration constants
├── server.js              # Application entry point
└── package.json           # Dependencies
```

## 🚀 Quick Start

### Prerequisites

- Node.js >= 18.0.0
- npm >= 9.0.0

### Installation

1. Clone the repository:
```bash
git clone <your-repo-url>
cd xrpl-streaming-payments
```

2. Install dependencies:
```bash
npm install
```

3. Set up Supabase Database:

This project uses **Supabase PostgreSQL** for persistent storage of channel state and claim history.

**Create a Supabase project:**
- Visit [supabase.com](https://supabase.com) and create a new project
- Go to **Settings** → **API** and copy your credentials
- Run the database migration from `migrations/001_initial_schema.sql` in the Supabase SQL Editor

See [migrations/README.md](migrations/README.md) for detailed setup instructions.

4. Configure environment variables:
```bash
cp .env.example .env
```

Edit `.env` and configure:
- `SUPABASE_URL`: Your Supabase project URL
- `SUPABASE_ANON_KEY`: Your Supabase anon/public key
- `SUPABASE_SERVICE_ROLE_KEY`: Your Supabase service role key (keep secret!)
- `XRPL_NETWORK`: Choose `testnet` (default), `devnet`, or `mainnet`
- `API_KEY`: Set a secure API key for authentication (optional)
- `PORT`: API server port (default: 3000)

4. Get test credentials:
   - Visit [XRPL Testnet Faucet](https://xrpl.org/xrp-testnet-faucet.html)
   - Generate sender and receiver wallets
   - Save the seeds securely (never commit to version control!)

### Running the Server

Development mode (with auto-reload):
```bash
npm run dev
```

Production mode:
```bash
npm start
```

The API will be available at `http://localhost:3000`

## 🤖 Using Agents (Recommended)

The **Agent** class provides a high-level interface for managing payment channels. Agents can act as senders, receivers, or both simultaneously.

### Quick Start with Agents

```javascript
const { Agent } = require('./src/core/agent');
const xrpl = require('xrpl');

// Create wallets
const senderWallet = xrpl.Wallet.fromSeed('sSenderSeed');
const receiverWallet = xrpl.Wallet.fromSeed('sReceiverSeed');

// Initialize agents
const sender = new Agent(senderWallet);
const receiver = new Agent(receiverWallet);

// Sender creates a channel
const channel = await sender.createChannelWithPeer(
  receiverWallet.address,
  '100000000' // 100 XRP
);

// Receiver registers the channel
await receiver.registerChannelFromPeer(
  channel.channelId,
  senderWallet.publicKey
);

// Start streaming
sender.startStreaming(channel.channelId, { ratePerSecond: '1000' });
receiver.startReceiving(channel.channelId);

// Generate and validate claims
const claim = sender.generateClaim(channel.channelId);
await receiver.validateClaim(channel.channelId, claim);

// Finalize on-chain
await receiver.finalizeClaim(channel.channelId);
```

See [examples/README.md](examples/README.md) for detailed examples including peer-to-peer scenarios.

## 📖 Usage Guide (REST API)

### 1. Create a Payment Channel

First, create a payment channel on the XRPL:

```javascript
const { createChannel } = require('./contracts/createChannel');
const xrpl = require('xrpl');

const senderWallet = xrpl.Wallet.fromSeed('sYourSenderSeed');
const destinationAddress = 'rReceiverAddress';
const amount = '100000000'; // 100 XRP in drops

const result = await createChannel(
  senderWallet,
  destinationAddress,
  amount,
  3600 // settle delay in seconds
);

console.log('Channel ID:', result.channelId);
```

### 2. Start a Streaming Session

**Sender side:**
```bash
curl -X POST http://localhost:3000/api/stream/start \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-api-key" \
  -d '{
    "channelId": "YOUR_CHANNEL_ID",
    "walletSeed": "sYourSenderSeed",
    "ratePerSecond": "1000",
    "role": "sender"
  }'
```

**Receiver side:**
```bash
curl -X POST http://localhost:3000/api/stream/start \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-api-key" \
  -d '{
    "channelId": "YOUR_CHANNEL_ID",
    "publicKey": "SENDER_PUBLIC_KEY",
    "role": "receiver"
  }'
```

### 3. Generate and Validate Claims

**Sender generates a claim:**
```bash
curl -X GET "http://localhost:3000/api/stream/claim?channelId=YOUR_CHANNEL_ID" \
  -H "Authorization: Bearer your-api-key"
```

**Receiver validates the claim:**
```bash
curl -X POST http://localhost:3000/api/stream/validate \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-api-key" \
  -d '{
    "channelId": "YOUR_CHANNEL_ID",
    "amount": "5000",
    "signature": "SIGNATURE_FROM_SENDER",
    "publicKey": "SENDER_PUBLIC_KEY"
  }'
```

### 4. Finalize on Chain

When ready to claim the XRP on-chain:

```bash
curl -X POST http://localhost:3000/api/stream/finalize \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer your-api-key" \
  -d '{
    "channelId": "YOUR_CHANNEL_ID",
    "receiverWalletSeed": "sYourReceiverSeed"
  }'
```

## 🔌 API Endpoints

### Stream Management

- `POST /api/stream/start` - Start streaming session
- `POST /api/stream/stop` - Stop streaming session
- `GET /api/stream/claim` - Generate signed claim (sender)
- `POST /api/stream/validate` - Validate claim (receiver)
- `POST /api/stream/finalize` - Finalize claim on-chain
- `GET /api/stream/status` - Get channel status
- `GET /api/stream/history` - Get claim history

### System

- `GET /health` - Health check
- `GET /` - API documentation

## 🔧 Configuration

Key configuration options in `config.js`:

```javascript
{
  channel: {
    DEFAULT_SETTLE_DELAY: 3600, // 1 hour
    MIN_CHANNEL_AMOUNT: '1000000', // 1 XRP
  },
  streaming: {
    DEFAULT_RATE_PER_SECOND: '1000', // 0.001 XRP/sec
    MAX_CLAIMS_PER_MINUTE: 60,
  },
  finalization: {
    minAmountToFinalize: '100000000', // 100 XRP
    maxTimeSinceLastFinalization: 3600000, // 1 hour
  }
}
```

## 🧪 Use Cases

1. **Video Streaming**: Pay per second of video content
2. **API Metering**: Pay for API calls in real-time
3. **IoT Micropayments**: Device-to-device micropayments
4. **Gaming**: In-game currency streaming
5. **Content Monetization**: Real-time payments for content consumption

## 🔐 Security Best Practices

1. **Never commit wallet seeds** to version control
2. **Use environment variables** for sensitive data
3. **Enable API key authentication** in production
4. **Use HTTPS** in production environments
5. **Implement rate limiting** to prevent abuse
6. **Regular channel monitoring** and finalization

## 📝 Development

Run tests:
```bash
npm test
```

Lint code:
```bash
npm run lint
```

## 🌐 XRPL Resources

- [XRPL Documentation](https://xrpl.org/)
- [Payment Channels Tutorial](https://xrpl.org/use-payment-channels.html)
- [XRPL Testnet Faucet](https://xrpl.org/xrp-testnet-faucet.html)
- [xrpl.js Library](https://js.xrpl.org/)

## 📄 License

MIT

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## ⚠️ Disclaimer

This software is provided as-is for educational and development purposes. Always test thoroughly on testnet before deploying to mainnet. The authors are not responsible for any loss of funds.

