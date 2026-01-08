/**
 * channelManager.js
 * Low-level payment channel and claim management
 * 
 * Handles the technical details of:
 * - Creating and registering channels
 * - Starting/stopping streaming sessions
 * - Generating and validating claims
 * - Finalizing claims on-chain
 * - Channel lifecycle management
 */

const { createChannel, getChannelInfo } = require('../../contracts/createChannel');
const { fundChannel } = require('../../contracts/fundChannel');
const { claimChannel } = require('../../contracts/claimChannel');
const { StreamingSigner } = require('./signer');
const { StreamingValidator, shouldFinalizeClaim } = require('./validator');
const { getChannelStore } = require('./channelStore');
const EventEmitter = require('events');

/**
 * Channel Manager
 * 
 * Manages low-level payment channel operations and claim lifecycle
 */
class ChannelManager extends EventEmitter {
  constructor(wallet, options = {}) {
    super();
    
    this.wallet = wallet;
    this.address = wallet.address;
    this.publicKey = wallet.publicKey;
    
    // Configuration
    this.config = {
      defaultSettleDelay: options.defaultSettleDelay || 3600,
      autoFinalize: options.autoFinalize !== undefined ? options.autoFinalize : false,
      maxClaimsPerMinute: options.maxClaimsPerMinute || 60,
      ...options,
    };
    
    // Active channels (channelId -> channel state)
    this.channels = new Map();
    
    // Active streaming sessions (channelId -> session)
    this.streamingSessions = new Map();
  }
  
  /**
   * Create a new payment channel
   * 
   * @param {string} receiverAddress - XRPL address of the receiver
   * @param {string} amount - Amount to lock in channel (drops)
   * @param {object} options - Channel options
   * @returns {Promise<object>} Channel creation result
   */
  async createChannel(receiverAddress, amount, options = {}) {
    try {
      const settleDelay = options.settleDelay || this.config.defaultSettleDelay;
      
      const result = await createChannel(
        this.wallet,
        receiverAddress,
        amount,
        settleDelay,
        this.publicKey
      );
      
      // Store channel information
      const channelState = {
        channelId: result.channelId,
        role: 'sender',
        peerAddress: receiverAddress,
        amount,
        settleDelay,
        createdAt: Date.now(),
        status: 'active',
        metadata: options.metadata || {},
        ...result,
      };
      
      this.channels.set(result.channelId, channelState);
      
      // Initialize in database
      const store = getChannelStore();
      await store.initializeChannel(result.channelId, {
        senderAddress: this.address,
        receiverAddress,
        totalAmount: amount,
        settleDelay,
        role: 'sender',
      });
      
      this.emit('channelCreated', channelState);
      
      return channelState;
      
    } catch (error) {
      this.emit('error', { type: 'channelCreation', error });
      throw error;
    }
  }
  
  /**
   * Register an existing channel (when you're the receiver)
   * 
   * @param {string} channelId - Channel ID from the ledger
   * @param {string} senderPublicKey - Public key of the sender
   * @param {object} options - Registration options
   * @returns {Promise<object>} Channel registration result
   */
  async registerChannel(channelId, senderPublicKey, options = {}) {
    try {
      // Get channel info from ledger
      const channelInfo = await getChannelInfo(channelId);
      
      // Verify we are the destination
      if (channelInfo.Destination !== this.address) {
        throw new Error('This manager is not the channel destination');
      }
      
      const channelState = {
        channelId,
        role: 'receiver',
        peerAddress: channelInfo.Account,
        senderPublicKey,
        amount: channelInfo.Amount,
        settleDelay: channelInfo.SettleDelay,
        createdAt: Date.now(),
        status: 'active',
        metadata: options.metadata || {},
        channelInfo,
      };
      
      this.channels.set(channelId, channelState);
      
      // Initialize in database
      const store = getChannelStore();
      await store.initializeChannel(channelId, {
        senderAddress: channelInfo.Account,
        receiverAddress: this.address,
        senderPublicKey,
        totalAmount: channelInfo.Amount,
        settleDelay: channelInfo.SettleDelay,
        role: 'receiver',
      });
      
      this.emit('channelRegistered', channelState);
      
      return channelState;
      
    } catch (error) {
      this.emit('error', { type: 'channelRegistration', error });
      throw error;
    }
  }
  
  /**
   * Start streaming payments (sender role)
   * 
   * @param {string} channelId - Channel ID
   * @param {string} ratePerSecond - Drops per second
   * @returns {object} Streaming session
   */
  startStreaming(channelId, ratePerSecond) {
    const channel = this.channels.get(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    
    if (channel.role !== 'sender') {
      throw new Error('Cannot start streaming on receiver channel');
    }
    
    if (this.streamingSessions.has(channelId)) {
      throw new Error('Streaming session already active for this channel');
    }
    
    const signer = new StreamingSigner(this.wallet, channelId, ratePerSecond);
    signer.start();
    
    const session = {
      channelId,
      signer,
      ratePerSecond,
      startTime: Date.now(),
      claimsGenerated: 0,
    };
    
    this.streamingSessions.set(channelId, session);
    this.emit('streamingStarted', { channelId, ratePerSecond });
    
    return session;
  }
  
  /**
   * Start receiving streaming payments (receiver role)
   * 
   * @param {string} channelId - Channel ID
   * @param {object} options - Validation options
   * @returns {object} Validation session
   */
  startReceiving(channelId, options = {}) {
    const channel = this.channels.get(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    
    if (channel.role !== 'receiver') {
      throw new Error('Cannot start receiving on sender channel');
    }
    
    if (this.streamingSessions.has(channelId)) {
      throw new Error('Receiving session already active for this channel');
    }
    
    const validator = new StreamingValidator(
      channelId,
      channel.senderPublicKey,
      {
        maxClaimsPerMinute: options.maxClaimsPerMinute || this.config.maxClaimsPerMinute,
        ...options,
      }
    );
    
    const session = {
      channelId,
      validator,
      startTime: Date.now(),
      claimsReceived: 0,
      claimsValid: 0,
      claimsInvalid: 0,
    };
    
    this.streamingSessions.set(channelId, session);
    this.emit('receivingStarted', { channelId });
    
    return session;
  }
  
  /**
   * Stop streaming/receiving on a channel
   * 
   * @param {string} channelId - Channel ID
   */
  stopStreaming(channelId) {
    const session = this.streamingSessions.get(channelId);
    if (!session) {
      return;
    }
    
    if (session.signer) {
      session.signer.stop();
    }
    
    this.streamingSessions.delete(channelId);
    this.emit('streamingStopped', { channelId });
  }
  
  /**
   * Generate a claim (sender role)
   * 
   * @param {string} channelId - Channel ID
   * @returns {object} Signed claim
   */
  generateClaim(channelId) {
    const session = this.streamingSessions.get(channelId);
    if (!session || !session.signer) {
      throw new Error('No active streaming session for this channel');
    }
    
    const claim = session.signer.signCurrentClaim();
    session.claimsGenerated++;
    
    this.emit('claimGenerated', { channelId, claim });
    
    return claim;
  }
  
  /**
   * Validate a claim (receiver role)
   * 
   * @param {string} channelId - Channel ID
   * @param {object} claim - Claim object with amount and signature
   * @returns {Promise<object>} Validation result
   */
  async validateClaim(channelId, claim, options = {}) {
    const session = this.streamingSessions.get(channelId);
    if (!session || !session.validator) {
      throw new Error('No active receiving session for this channel');
    }
    
    session.claimsReceived++;
    
    const result = await session.validator.validateStreamingClaim(
      claim.amount,
      claim.signature
    );
    
    if (result.valid) {
      session.claimsValid++;
      this.emit('claimValidated', { channelId, claim, result });
      
      // Check if auto-finalization is enabled and not explicitly disabled
      const shouldAutoFinalize = this.config.autoFinalize && options.finalizeOnChain !== false;
      
      if (shouldAutoFinalize) {
        const shouldFinalize = await shouldFinalizeClaim(channelId);
        if (shouldFinalize.shouldFinalize) {
          await this.finalizeClaim(channelId);
        }
      }
    } else {
      session.claimsInvalid++;
      this.emit('claimRejected', { channelId, claim, result });
    }
    
    return result;
  }
  
  /**
   * Finalize the current claim on-chain (receiver role)
   * 
   * @param {string} channelId - Channel ID
   * @returns {Promise<object>} Claim transaction result
   */
  async finalizeClaim(channelId) {
    const channel = this.channels.get(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    
    if (channel.role !== 'receiver') {
      throw new Error('Only receiver can finalize claims');
    }
    
    // Get the latest claim from database
    const store = getChannelStore();
    const channelData = await store.getChannelData(channelId);
    
    if (!channelData || !channelData.lastValidAmount) {
      throw new Error('No valid claims to finalize');
    }
    
    const amount = channelData.lastValidAmount;
    const signature = channelData.lastSignature;
    const publicKey = channelData.publicKey;
    
    // Submit claim transaction
    const result = await claimChannel(
      this.wallet,
      channelId,
      amount,
      signature,
      publicKey
    );
    
    // Update finalized amount
    await store.updateFinalizedAmount(channelId, amount);
    
    this.emit('claimFinalized', { channelId, amount, result });
    
    return result;
  }
  
  /**
   * Add more funds to an existing channel (sender role)
   * 
   * @param {string} channelId - Channel ID
   * @param {string} additionalAmount - Amount to add (drops)
   * @returns {Promise<object>} Fund transaction result
   */
  async addFunds(channelId, additionalAmount) {
    const channel = this.channels.get(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    
    if (channel.role !== 'sender') {
      throw new Error('Only sender can add funds');
    }
    
    const result = await fundChannel(this.wallet, channelId, additionalAmount);
    
    // Update channel amount
    const currentAmount = BigInt(channel.amount);
    const newAmount = currentAmount + BigInt(additionalAmount);
    channel.amount = newAmount.toString();
    
    this.emit('channelFunded', { channelId, additionalAmount, result });
    
    return result;
  }
  
  /**
   * Get channel status
   * 
   * @param {string} channelId - Channel ID
   * @returns {Promise<object>} Channel status including stats
   */
  async getChannelStatus(channelId) {
    const channel = this.channels.get(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    
    const store = getChannelStore();
    const stats = await store.getChannelStats(channelId);
    const session = this.streamingSessions.get(channelId);
    
    return {
      ...channel,
      stats,
      activeSession: session ? {
        startTime: session.startTime,
        claimsGenerated: session.claimsGenerated,
        claimsReceived: session.claimsReceived,
        claimsValid: session.claimsValid,
        claimsInvalid: session.claimsInvalid,
      } : null,
    };
  }
  
  /**
   * Get all channels
   * 
   * @returns {Array<object>} Array of channel states
   */
  getChannels() {
    return Array.from(this.channels.values());
  }
  
  /**
   * Get active streaming sessions
   * 
   * @returns {Array<object>} Array of active sessions
   */
  getActiveSessions() {
    return Array.from(this.streamingSessions.values());
  }
  
  /**
   * Shutdown the manager gracefully
   */
  shutdown() {
    // Stop all streaming sessions
    for (const [channelId] of this.streamingSessions) {
      this.stopStreaming(channelId);
    }
    
    this.emit('shutdown');
  }
}

module.exports = {
  ChannelManager,
};
