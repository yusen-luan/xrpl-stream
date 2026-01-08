/**
 * agent.js
 * High-level service agent for offering and hiring services
 * 
 * An Agent focuses on:
 * - Offering services (registering contracts)
 * - Hiring services (subscribing to contracts)
 * - Service discovery
 * - Service lifecycle management
 * 
 * Low-level channel/claim operations delegated to ChannelManager
 */

const { ServiceContract, getContractRegistry } = require('./contract');
const { ChannelManager } = require('./channelManager');
const EventEmitter = require('events');

/**
 * Service Agent
 * 
 * High-level abstraction for offering and hiring services
 */
class Agent extends EventEmitter {
  constructor(wallet, options = {}) {
    super();
    
    this.wallet = wallet;
    this.address = wallet.address;
    this.publicKey = wallet.publicKey;
    
    // Delegate channel/claim management to ChannelManager
    this.channelManager = new ChannelManager(wallet, options);
    
    // Forward important events from channel manager
    this.channelManager.on('channelCreated', (data) => this.emit('channelCreated', data));
    this.channelManager.on('claimFinalized', (data) => this.emit('claimFinalized', data));
    this.channelManager.on('error', (data) => this.emit('error', data));
    
    // Service contracts this agent offers
    this.serviceContracts = new Map(); // contractId -> ServiceContract
    
    // Active service subscriptions (contractId -> array of channelIds)
    this.serviceSubscriptions = new Map();
    
    console.log(`✓ Agent initialized: ${this.address}`);
  }
  
  
  // ====================================================================
  // SERVICE OFFERING & HIRING
  // ====================================================================
  
  /**
   * Register a service contract that this agent offers
   * 
   * @param {object|ServiceContract} contract - Service contract configuration
   * @returns {Promise<ServiceContract>} Registered contract
   */
  async registerService(contract) {
    try {
      // Ensure contract has agent info
      if (!(contract instanceof ServiceContract)) {
        contract = new ServiceContract({
          ...contract,
          agentAddress: this.address,
          agentPublicKey: this.publicKey,
        });
      }
      
      // Register with global registry
      const registry = getContractRegistry();
      await registry.registerContract(contract);
      
      // Store locally
      this.serviceContracts.set(contract.id, contract);
      
      // Listen for subscription events
      contract.on('subscriptionAdded', (sub) => {
        this.emit('serviceSubscribed', { contractId: contract.id, subscription: sub });
      });
      
      contract.on('subscriptionRemoved', (sub) => {
        this.emit('serviceUnsubscribed', { contractId: contract.id, subscription: sub });
      });
      
      console.log(`✓ Registered service: ${contract.name}`);
      this.emit('serviceRegistered', contract);
      
      return contract;
      
    } catch (error) {
      console.error('Error registering service:', error);
      this.emit('error', { type: 'serviceRegistration', error });
      throw error;
    }
  }
  
  /**
   * Subscribe to a service offered by another agent
   * 
   * @param {string} contractId - Service contract ID
   * @param {object} options - Subscription options (plan, durationSeconds, amount)
   * @returns {Promise<object>} Channel and subscription info
   */
  async subscribeToService(contractId, options = {}) {
    try {
      const registry = getContractRegistry();
      const contract = await registry.getContract(contractId);
      
      if (!contract) {
        throw new Error(`Service contract not found: ${contractId}`);
      }
      
      if (!contract.canAcceptNewSubscription()) {
        throw new Error(`Service cannot accept new subscriptions: ${contract.name}`);
      }
      
      console.log(`\n📝 Subscribing to service: ${contract.name}`);
      console.log(`   Provider: ${contract.agentAddress}`);
      console.log(`   Rate: ${parseInt(contract.pricing.rate) / 1000000} XRP/sec (${contract.pricing.unit})`);
      console.log(`   Frequency: packet every ${contract.pricing.frequency}s`);
      
      // Calculate channel amount (duration in seconds)
      const durationSeconds = options.durationSeconds || options.duration || 3600; // 1 hour default
      const channelAmount = options.amount || contract.calculateChannelAmount(durationSeconds);
      
      if (!contract.validateChannelAmount(channelAmount)) {
        throw new Error(`Channel amount too low. Minimum: ${parseInt(contract.pricing.minChannelAmount) / 1000000} XRP`);
      }
      
      // Create payment channel via ChannelManager
      const channel = await this.channelManager.createChannel(
        contract.agentAddress,
        channelAmount,
        {
          settleDelay: contract.config.settleDelay,
          metadata: { contractId: contract.id },
        }
      );
      
      // Start streaming at contract rate
      this.channelManager.startStreaming(channel.channelId, contract.pricing.rate);
      
      // Track subscription
      if (!this.serviceSubscriptions.has(contract.id)) {
        this.serviceSubscriptions.set(contract.id, []);
      }
      this.serviceSubscriptions.get(contract.id).push(channel.channelId);
      
      // Record subscription in contract
      contract.addSubscription(channel.channelId, this.address, {
        serviceType: contract.serviceType,
        startedAt: Date.now(),
      });
      
      console.log(`✓ Subscribed to service: ${contract.name}`);
      this.emit('subscribedToService', { contract, channel });
      
      return {
        contract,
        channel,
        subscription: {
          channelId: channel.channelId,
          contractId: contract.id,
          serviceType: contract.serviceType,
          rate: contract.pricing.rate,
          frequency: contract.pricing.frequency,
          unit: contract.pricing.unit,
        },
      };
      
    } catch (error) {
      console.error('Error subscribing to service:', error);
      this.emit('error', { type: 'serviceSubscription', error });
      throw error;
    }
  }
  
  /**
   * Unsubscribe from a service
   * 
   * @param {string} channelId - Channel ID
   * @returns {Promise<void>}
   */
  async unsubscribeFromService(channelId) {
    const channel = this.channelManager.channels.get(channelId);
    if (!channel) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    
    // Stop streaming
    this.channelManager.stopStreaming(channelId);
    
    // If channel has a contract, remove subscription
    const contractId = channel.metadata?.contractId;
    if (contractId) {
      const registry = getContractRegistry();
      const contract = await registry.getContract(contractId);
      if (contract) {
        contract.removeSubscription(channelId);
      }
      
      // Remove from tracking
      const channels = this.serviceSubscriptions.get(contractId);
      if (channels) {
        const index = channels.indexOf(channelId);
        if (index > -1) {
          channels.splice(index, 1);
        }
        if (channels.length === 0) {
          this.serviceSubscriptions.delete(contractId);
        }
      }
    }
    
    console.log(`✓ Unsubscribed from service on channel: ${channelId}`);
    this.emit('unsubscribedFromService', { channelId });
  }
  
  /**
   * Handle incoming service request (when you're the provider)
   * 
   * @param {string} channelId - Channel ID from customer
   * @param {string} senderPublicKey - Customer's public key
   * @returns {Promise<object>} Registered channel
   */
  async acceptServiceRequest(channelId, senderPublicKey) {
    const channel = await this.channelManager.registerChannel(channelId, senderPublicKey);
    this.channelManager.startReceiving(channelId);
    
    console.log(`✓ Accepting service request on channel: ${channelId}`);
    return channel;
  }
  
  /**
   * Discover available services
   * 
   * @param {object} filters - Search filters
   * @returns {Promise<Array<ServiceContract>>} Matching contracts
   */
  async discoverServices(filters = {}) {
    const registry = getContractRegistry();
    
    if (filters.serviceType) {
      return await registry.discoverByServiceType(filters.serviceType);
    }
    
    if (filters.category) {
      return await registry.discoverByCategory(filters.category);
    }
    
    if (filters.query) {
      return await registry.search(filters.query);
    }
    
    return await registry.getAllActive();
  }
  
  /**
   * Get services offered by this agent
   * 
   * @returns {Array<ServiceContract>} Agent's service contracts
   */
  getOfferedServices() {
    return Array.from(this.serviceContracts.values());
  }
  
  /**
   * Get active subscriptions to services (as customer)
   * 
   * @returns {Array<object>} Active service subscriptions
   */
  getActiveSubscriptions() {
    const subscriptions = [];
    
    for (const [contractId, channelIds] of this.serviceSubscriptions) {
      for (const channelId of channelIds) {
        const channel = this.channelManager.channels.get(channelId);
        if (channel) {
          subscriptions.push({
            channelId,
            contractId,
            peerAddress: channel.peerAddress,
            amount: channel.amount,
          });
        }
      }
    }
    
    return subscriptions;
  }
  
  /**
   * Get subscription count for a specific service (useful for scaled plans)
   * 
   * @param {string} contractId - Service contract ID
   * @returns {number} Number of active channels for this service
   */
  getSubscriptionCount(contractId) {
    const channels = this.serviceSubscriptions.get(contractId);
    return channels ? channels.length : 0;
  }
  
  /**
   * Shutdown the agent gracefully
   */
  async shutdown() {
    console.log(`\n🛑 Shutting down agent: ${this.address}`);
    
    // Shutdown channel manager
    this.channelManager.shutdown();
    
    this.emit('shutdown');
    console.log(`✓ Agent shutdown complete`);
  }
  
  /**
   * Access to underlying channel manager (for advanced use cases)
   * 
   * @returns {ChannelManager} The channel manager instance
   */
  getChannelManager() {
    return this.channelManager;
  }
  
  /**
   * Pause a service (stop accepting new subscriptions)
   * 
   * @param {string} contractId - Contract ID to pause
   */
  async pauseService(contractId) {
    const contract = this.serviceContracts.get(contractId);
    if (!contract) {
      throw new Error('Service contract not found');
    }
    
    contract.pause();
    console.log(`⏸️  Paused service: ${contract.name}`);
  }
  
  /**
   * Resume a paused service
   * 
   * @param {string} contractId - Contract ID to resume
   */
  async resumeService(contractId) {
    const contract = this.serviceContracts.get(contractId);
    if (!contract) {
      throw new Error('Service contract not found');
    }
    
    contract.resume();
    console.log(`▶️  Resumed service: ${contract.name}`);
  }
  
  /**
   * Get service statistics
   * 
   * @param {string} contractId - Contract ID
   * @returns {Promise<object>} Service statistics
   */
  async getServiceStats(contractId) {
    const contract = this.serviceContracts.get(contractId);
    if (!contract) {
      throw new Error('Service contract not found');
    }
    
    const activeCount = contract.getActiveSubscriptionCount();
    const maxStreams = contract.config.maxConcurrentStreams;
    
    return {
      contractId: contract.id,
      name: contract.name,
      status: contract.status,
      pricing: {
        rate: contract.pricing.rate,
        frequency: contract.pricing.frequency,
        unit: contract.pricing.unit,
      },
      activeSubscriptions: activeCount,
      maxConcurrentStreams: maxStreams,
      utilizationPercent: Math.round((activeCount / maxStreams) * 100),
      totalRevenue: await this._calculateServiceRevenue(contractId),
    };
  }
  
  /**
   * Calculate total revenue for a service
   * @private
   */
  async _calculateServiceRevenue(contractId) {
    const contract = this.serviceContracts.get(contractId);
    if (!contract) return '0';
    
    const { getChannelStore } = require('./channelStore');
    const store = getChannelStore();
    let totalRevenue = 0n;
    
    for (const [channelId] of contract.activeSubscriptions) {
      try {
        const stats = await store.getChannelStats(channelId);
        totalRevenue += BigInt(stats?.lastFinalizedAmount || '0');
      } catch (err) {
        // Skip channels with errors
        continue;
      }
    }
    
    return totalRevenue.toString();
  }
}

module.exports = {
  Agent,
  ChannelManager: require('./channelManager').ChannelManager,
};
