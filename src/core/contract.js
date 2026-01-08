/**
 * contract.js
 * Service Contract system for agent-to-agent service discovery and streaming
 * 
 * Contracts define services that agents offer, allowing other agents to discover
 * and establish payment channels for those services automatically.
 * 
 * PRICING MODEL:
 * - frequency: Number (in seconds) - how often streaming packets are sent
 * - costPerInterval: String (XRP drops) - cost per frequency interval
 * - rate: String (calculated) - drops/second (costPerInterval / frequency)
 * - unit: String - description of what customer gets (e.g., 'per MB-hour')
 * 
 * This makes verification simple: check if packets arrive at expected frequency
 * with expected cost. Services use smallest quantum units for easy scaling.
 * 
 * Examples:
 * - Video streaming: frequency=1s, cost=100 drops/s
 * - API access: frequency=0.1s (10 calls/sec), cost=1 drop/call
 * - Data storage: frequency=3600s (1hr), cost=2 drops/MB-hr
 * - Compute service: frequency=1s, cost=3 drops/CPU-sec
 */

const { getChannelStore } = require('./channelStore');
const EventEmitter = require('events');
const crypto = require('crypto');

/**
 * Service Contract
 * 
 * Defines a service that an agent offers and the payment terms
 */
class ServiceContract extends EventEmitter {
  constructor(config) {
    super();
    
    this.id = config.id || this._generateId();
    this.agentAddress = config.agentAddress; // XRPL address of service provider
    this.agentPublicKey = config.agentPublicKey;
    
    // Service metadata
    this.name = config.name;
    this.description = config.description;
    this.serviceType = config.serviceType; // 'video', 'api', 'storage', 'compute', 'custom'
    this.category = config.category; // 'media', 'data', 'infrastructure', etc.
    this.version = config.version || '1.0.0';
    
    // Payment terms - simplified for easy verification
    this.pricing = {
      frequency: config.pricing?.frequency || 1, // Seconds between streaming packets (packet send interval)
      costPerInterval: config.pricing?.costPerInterval || '1000', // XRP drops per frequency interval
      rate: null, // Calculated: drops/second (set below)
      unit: config.pricing?.unit || 'second', // Description: 'per second', 'per MB-hour', 'per call', etc.
      minChannelAmount: config.pricing?.minChannelAmount || '10000000', // 10 XRP minimum
      recommendedChannelAmount: config.pricing?.recommendedChannelAmount || '100000000', // 100 XRP recommended
      currency: 'XRP',
    };
    
    // Calculate rate (drops/second) from frequency and cost
    this.pricing.rate = Math.floor(parseFloat(this.pricing.costPerInterval) / this.pricing.frequency).toString();
    
    // Service configuration
    this.config = {
      maxConcurrentStreams: config.maxConcurrentStreams || 10,
      autoFinalizationThreshold: config.autoFinalizationThreshold || '50000000', // 50 XRP
      settleDelay: config.settleDelay || 3600,
      requiresAuthentication: config.requiresAuthentication !== undefined ? config.requiresAuthentication : false,
      metadata: config.metadata || {},
    };
    
    // Service endpoints/access
    this.endpoints = config.endpoints || [];
    
    // Status
    this.status = 'active'; // 'active', 'paused', 'inactive'
    this.createdAt = Date.now();
    this.updatedAt = Date.now();
    
    // Active subscriptions (consumers)
    this.activeSubscriptions = new Map(); // channelId -> subscription info
  }
  
  _generateId() {
    return `contract_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
  
  /**
   * Convert to JSON for storage/transmission
   */
  toJSON() {
    return {
      id: this.id,
      agentAddress: this.agentAddress,
      agentPublicKey: this.agentPublicKey,
      name: this.name,
      description: this.description,
      serviceType: this.serviceType,
      category: this.category,
      version: this.version,
      pricing: this.pricing,
      config: this.config,
      endpoints: this.endpoints,
      status: this.status,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
  
  /**
   * Create from JSON
   */
  static fromJSON(json) {
    return new ServiceContract(json);
  }
  
  /**
   * Register a new subscription (consumer started streaming)
   */
  addSubscription(channelId, consumerAddress, metadata = {}) {
    const subscription = {
      channelId,
      consumerAddress,
      startedAt: Date.now(),
      lastClaimAt: null,
      totalClaimed: '0',
      status: 'active',
      ...metadata,
    };
    
    this.activeSubscriptions.set(channelId, subscription);
    this.emit('subscriptionAdded', subscription);
    
    return subscription;
  }
  
  /**
   * Update subscription when claim is received
   */
  updateSubscription(channelId, claimAmount) {
    const subscription = this.activeSubscriptions.get(channelId);
    if (!subscription) {
      throw new Error('Subscription not found');
    }
    
    subscription.lastClaimAt = Date.now();
    subscription.totalClaimed = claimAmount;
    
    this.emit('subscriptionUpdated', subscription);
  }
  
  /**
   * Remove subscription (consumer stopped streaming)
   */
  removeSubscription(channelId) {
    const subscription = this.activeSubscriptions.get(channelId);
    if (subscription) {
      subscription.status = 'completed';
      subscription.endedAt = Date.now();
      this.activeSubscriptions.delete(channelId);
      this.emit('subscriptionRemoved', subscription);
    }
  }
  
  /**
   * Get active subscription count
   */
  getActiveSubscriptionCount() {
    return this.activeSubscriptions.size;
  }
  
  /**
   * Check if service can accept new subscriptions
   */
  canAcceptNewSubscription() {
    return (
      this.status === 'active' &&
      this.activeSubscriptions.size < this.config.maxConcurrentStreams
    );
  }
  
  /**
   * Calculate recommended channel amount for duration (in seconds)
   * @param {number} durationSeconds - Duration in seconds
   * @returns {string} Amount in drops with 20% buffer
   */
  calculateChannelAmount(durationSeconds) {
    const rate = BigInt(this.pricing.rate); // drops per second
    const duration = BigInt(Math.floor(durationSeconds));
    const amount = rate * duration;
    
    // Add 20% buffer
    const buffered = (amount * 120n) / 100n;
    
    return buffered.toString();
  }
  
  /**
   * Validate if a channel amount is sufficient
   */
  validateChannelAmount(amount) {
    const amountBigInt = BigInt(amount);
    const minAmount = BigInt(this.pricing.minChannelAmount);
    
    return amountBigInt >= minAmount;
  }
  
  /**
   * Pause the service (stop accepting new subscriptions)
   */
  pause() {
    this.status = 'paused';
    this.updatedAt = Date.now();
    this.emit('statusChanged', { status: 'paused' });
  }
  
  /**
   * Resume the service
   */
  resume() {
    this.status = 'active';
    this.updatedAt = Date.now();
    this.emit('statusChanged', { status: 'active' });
  }
  
  /**
   * Deactivate the service
   */
  deactivate() {
    this.status = 'inactive';
    this.updatedAt = Date.now();
    this.emit('statusChanged', { status: 'inactive' });
  }
}

/**
 * Contract Registry
 * 
 * Manages service contracts with Supabase persistence
 */
class ContractRegistry {
  constructor() {
    this.contracts = new Map(); // Local cache: contractId -> ServiceContract
    this.initialized = false;
  }
  
  /**
   * Get Supabase client
   * @private
   */
  _getSupabase() {
    const store = getChannelStore();
    return store.supabase;
  }
  
  /**
   * Initialize the registry (load contracts from Supabase)
   */
  async initialize() {
    if (this.initialized) return;
    
    try {
      const supabase = this._getSupabase();
      
      // If Supabase is not configured, use in-memory storage
      if (!supabase) {
        console.log('Supabase not configured - using in-memory contract registry');
        this.initialized = true;
        return;
      }
      
      // Load all active contracts from database
      const { data: contracts, error } = await supabase
        .from('service_contracts')
        .select('*')
        .eq('status', 'active');
      
      if (error) throw error;
      
      // Populate cache
      if (contracts) {
        for (const contractData of contracts) {
          const contract = this._contractFromDB(contractData);
          this.contracts.set(contract.id, contract);
        }
      }
      
      this.initialized = true;
      console.log(`✓ Contract registry initialized (${contracts?.length || 0} contracts loaded)`);
    } catch (error) {
      console.error('Error initializing contract registry:', error);
      throw error;
    }
  }
  
  /**
   * Convert database row to ServiceContract
   * @private
   */
  _contractFromDB(row) {
    return new ServiceContract({
      id: row.contract_id,
      agentAddress: row.agent_address,
      agentPublicKey: row.agent_public_key,
      name: row.name,
      description: row.description,
      serviceType: row.service_type,
      category: row.category,
      version: row.version,
      pricing: row.pricing,
      config: row.config,
      endpoints: row.endpoints,
      status: row.status,
    });
  }
  
  /**
   * Convert ServiceContract to database row
   * @private
   */
  _contractToDB(contract) {
    return {
      contract_id: contract.id,
      agent_address: contract.agentAddress,
      agent_public_key: contract.agentPublicKey,
      name: contract.name,
      description: contract.description,
      service_type: contract.serviceType,
      category: contract.category,
      version: contract.version,
      pricing: contract.pricing,
      config: contract.config,
      endpoints: contract.endpoints,
      status: contract.status,
    };
  }
  
  /**
   * Register agent in database
   * @private
   */
  async _ensureAgent(agentAddress, publicKey) {
    const supabase = this._getSupabase();
        // Skip if Supabase not configured
    if (!supabase) return;
        const { error } = await supabase
      .from('agents')
      .upsert({
        agent_address: agentAddress,
        public_key: publicKey,
        last_active_at: new Date().toISOString(),
      }, {
        onConflict: 'agent_address',
      });
    
    if (error) throw error;
  }
  
  /**
   * Register a new service contract
   */
  async registerContract(contract) {
    await this.initialize();
    
    if (!(contract instanceof ServiceContract)) {
      contract = new ServiceContract(contract);
    }
    
    const supabase = this._getSupabase();
    
    // Ensure agent exists
    await this._ensureAgent(contract.agentAddress, contract.agentPublicKey);
    
    // Insert contract into database (if Supabase is configured)
    if (supabase) {
      const { error } = await supabase
        .from('service_contracts')
        .insert(this._contractToDB(contract));
      
      if (error) throw error;
    }
    
    // Update cache
    this.contracts.set(contract.id, contract);
    
    console.log(`✓ Registered contract: ${contract.name} (${contract.id})`);
    
    return contract;
  }
  
  /**
   * Get a contract by ID
   */
  async getContract(contractId) {
    await this.initialize();
    
    // Check cache first
    if (this.contracts.has(contractId)) {
      return this.contracts.get(contractId);
    }
    
    const supabase = this._getSupabase();
    if (!supabase) {
      // No Supabase - only use in-memory cache
      return null;
    }
    
    // Query database
    const { data, error } = await supabase
      .from('service_contracts')
      .select('*')
      .eq('contract_id', contractId)
      .single();
    
    if (error || !data) return null;
    
    // Add to cache
    const contract = this._contractFromDB(data);
    this.contracts.set(contract.id, contract);
    
    return contract;
  }
  
  /**
   * Get all contracts for an agent
   */
  async getAgentContracts(agentAddress) {
    await this.initialize();
    
    const supabase = this._getSupabase();
    if (!supabase) {
      // No Supabase - filter from in-memory cache
      return Array.from(this.contracts.values())
        .filter(c => c.agentAddress === agentAddress);
    }
    
    const { data, error } = await supabase
      .from('service_contracts')
      .select('*')
      .eq('agent_address', agentAddress);
    
    if (error) throw error;
    
    return (data || []).map(row => this._contractFromDB(row));
  }
  
  /**
   * Discover contracts by service type
   */
  async discoverByServiceType(serviceType) {
    await this.initialize();
    
    const supabase = this._getSupabase();
    if (!supabase) {
      // No Supabase - filter from in-memory cache
      return Array.from(this.contracts.values())
        .filter(c => c.serviceType === serviceType && c.status === 'active');
    }
    
    const { data, error } = await supabase
      .from('service_contracts')
      .select('*')
      .eq('service_type', serviceType)
      .eq('status', 'active');
    
    if (error) throw error;
    
    return (data || []).map(row => this._contractFromDB(row));
  }
  
  /**
   * Discover contracts by category
   */
  async discoverByCategory(category) {
    await this.initialize();
    
    const supabase = this._getSupabase();
    if (!supabase) {
      // No Supabase - filter from in-memory cache
      return Array.from(this.contracts.values())
        .filter(c => c.category === category && c.status === 'active');
    }
    
    const { data, error } = await supabase
      .from('service_contracts')
      .select('*')
      .eq('category', category)
      .eq('status', 'active');
    
    if (error) throw error;
    
    return (data || []).map(row => this._contractFromDB(row));
  }
  
  /**
   * Search contracts using PostgreSQL full-text search
   */
  async search(query) {
    await this.initialize();
    
    const supabase = this._getSupabase();
    if (!supabase) {
      // No Supabase - simple in-memory search
      const lowerQuery = query.toLowerCase();
      return Array.from(this.contracts.values())
        .filter(c => 
          c.status === 'active' && (
            c.name.toLowerCase().includes(lowerQuery) ||
            c.description.toLowerCase().includes(lowerQuery) ||
            c.serviceType.toLowerCase().includes(lowerQuery) ||
            c.category.toLowerCase().includes(lowerQuery)
          )
        );
    }
    
    // Use PostgreSQL full-text search
    const { data, error } = await supabase
      .from('service_contracts')
      .select('*')
      .eq('status', 'active')
      .textSearch('name, description, service_type, category', query, {
        type: 'websearch',
        config: 'english',
      });
    
    if (error) {
      // Fallback to ILIKE if full-text search fails
      const { data: fallbackData, error: fallbackError } = await supabase
        .from('service_contracts')
        .select('*')
        .eq('status', 'active')
        .or(`name.ilike.%${query}%,description.ilike.%${query}%,service_type.ilike.%${query}%,category.ilike.%${query}%`);
      
      if (fallbackError) throw fallbackError;
      return (fallbackData || []).map(row => this._contractFromDB(row));
    }
    
    return (data || []).map(row => this._contractFromDB(row));
  }
  
  /**
   * Get all active contracts
   */
  async getAllActive() {
    await this.initialize();
    
    const supabase = this._getSupabase();
    if (!supabase) {
      // No Supabase - filter from in-memory cache
      return Array.from(this.contracts.values())
        .filter(c => c.status === 'active')
        .sort((a, b) => b.createdAt - a.createdAt);
    }
    
    const { data, error } = await supabase
      .from('service_contracts')
      .select('*')
      .eq('status', 'active')
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    
    return (data || []).map(row => this._contractFromDB(row));
  }
  
  /**
   * Update a contract
   */
  async updateContract(contractId, updates) {
    await this.initialize();
    
    const supabase = this._getSupabase();
    
    if (!supabase) {
      // No Supabase - update in-memory cache only
      const contract = this.contracts.get(contractId);
      if (!contract) throw new Error(`Contract ${contractId} not found`);
      
      Object.assign(contract, updates);
      contract.updatedAt = Date.now();
      return contract;
    }
    
    // Update in database
    const { data, error } = await supabase
      .from('service_contracts')
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq('contract_id', contractId)
      .select()
      .single();
    
    if (error) throw error;
    
    // Update cache
    const contract = this._contractFromDB(data);
    this.contracts.set(contract.id, contract);
    
    return contract;
  }
  
  /**
   * Remove a contract
   */
  async removeContract(contractId) {
    await this.initialize();
    
    const supabase = this._getSupabase();
    
    if (supabase) {
      const { error } = await supabase
        .from('service_contracts')
        .delete()
        .eq('contract_id', contractId);
      
      if (error) throw error;
    }
    
    // Remove from cache
    this.contracts.delete(contractId);
    
    console.log(`✓ Removed contract: ${contractId}`);
    
    return true;
  }
  
  /**
   * Get registry statistics from Supabase
   */
  async getStats() {
    await this.initialize();
    
    const supabase = this._getSupabase();
    
    if (!supabase) {
      // No Supabase - compute from in-memory cache
      const contracts = Array.from(this.contracts.values());
      const active = contracts.filter(c => c.status === 'active').length;
      const paused = contracts.filter(c => c.status === 'paused').length;
      const inactive = contracts.filter(c => c.status === 'inactive').length;
      
      const providerAddresses = new Set(contracts.map(c => c.agentAddress));
      
      const byType = {};
      const byCategory = {};
      
      for (const contract of contracts) {
        byType[contract.serviceType] = (byType[contract.serviceType] || 0) + 1;
        byCategory[contract.category] = (byCategory[contract.category] || 0) + 1;
      }
      
      return {
        total: contracts.length,
        active,
        paused,
        inactive,
        providers: providerAddresses.size,
        byType,
        byCategory,
      };
    }
    
    // Get status counts
    const { data: statusCounts } = await supabase
      .from('service_contracts')
      .select('status', { count: 'exact', head: false });
    
    const active = statusCounts?.filter(c => c.status === 'active').length || 0;
    const paused = statusCounts?.filter(c => c.status === 'paused').length || 0;
    const inactive = statusCounts?.filter(c => c.status === 'inactive').length || 0;
    
    // Get provider count
    const { data: providers } = await supabase
      .from('agents')
      .select('agent_address', { count: 'exact', head: true });
    
    // Get type/category breakdowns
    const { data: contracts } = await supabase
      .from('service_contracts')
      .select('service_type, category');
    
    const byType = {};
    const byCategory = {};
    
    if (contracts) {
      for (const contract of contracts) {
        byType[contract.service_type] = (byType[contract.service_type] || 0) + 1;
        byCategory[contract.category] = (byCategory[contract.category] || 0) + 1;
      }
    }
    
    return {
      total: statusCounts?.length || 0,
      active,
      paused,
      inactive,
      providers: providers || 0,
      byType,
      byCategory,
    };
  }
}

// Singleton registry instance
let registryInstance = null;

/**
 * Get the singleton contract registry
 */
function getContractRegistry() {
  if (!registryInstance) {
    registryInstance = new ContractRegistry();
  }
  return registryInstance;
}

/**
 * Create a contract from a template
 */
function createContractFromTemplate(templateName, agentAddress, agentPublicKey, customConfig = {}) {
  const templates = {
    'video-streaming': {
      name: 'Video Streaming Service',
      description: 'High-quality video streaming with per-second billing',
      serviceType: 'video',
      category: 'media',
      pricing: {
        frequency: 1, // Send payment packet every 1 second
        costPerInterval: '100', // 100 drops per second (0.0001 XRP/sec)
        unit: 'per second of video',
        minChannelAmount: '10000000', // 10 XRP
        recommendedChannelAmount: '100000000', // 100 XRP
      },
      maxConcurrentStreams: 100,
    },
    
    'api-access': {
      name: 'API Access Service',
      description: 'Pay-per-request API access with rate limiting',
      serviceType: 'api',
      category: 'infrastructure',
      pricing: {
        frequency: 0.1, // Up to 10 API calls per second (packet every 0.1s)
        costPerInterval: '1', // 1 drop per call (10 drops/sec if at rate limit)
        unit: 'per API call',
        minChannelAmount: '1000000', // 1 XRP
        recommendedChannelAmount: '10000000', // 10 XRP
      },
      maxConcurrentStreams: 1000,
    },
    
    'data-storage': {
      name: 'Data Storage Service',
      description: 'Decentralized data storage billed per MB-hour (smallest quantum for scaling)',
      serviceType: 'storage',
      category: 'infrastructure',
      pricing: {
        frequency: 3600, // Check/bill every hour (1 hour = 3600 seconds)
        costPerInterval: '2', // 2 drops per MB per hour (~1.4 drops/GB-month)
        unit: 'per MB-hour',
        minChannelAmount: '5000000', // 5 XRP
        recommendedChannelAmount: '50000000', // 50 XRP
      },
      maxConcurrentStreams: 50,
    },
    
    'compute-service': {
      name: 'Compute Service',
      description: 'On-demand compute resources billed per CPU-second',
      serviceType: 'compute',
      category: 'infrastructure',
      pricing: {
        frequency: 1, // Bill every second
        costPerInterval: '3', // 3 drops/second (~10,800 drops/hour = 0.0108 XRP/CPU-hour)
        unit: 'per CPU-second',
        minChannelAmount: '10000000', // 10 XRP
        recommendedChannelAmount: '100000000', // 100 XRP
      },
      maxConcurrentStreams: 20,
    },
  };
  
  const template = templates[templateName];
  if (!template) {
    throw new Error(`Unknown template: ${templateName}`);
  }
  
  return new ServiceContract({
    agentAddress,
    agentPublicKey,
    ...template,
    ...customConfig,
  });
}

module.exports = {
  ServiceContract,
  ContractRegistry,
  getContractRegistry,
  createContractFromTemplate,
};
