/**
 * channelStore.js
 * Supabase PostgreSQL storage for tracking payment channel state
 * 
 * Since streaming happens off-chain, we need to track the highest signed
 * amount received so far and other channel metadata in a database.
 * 
 * Database Schema:
 * 
 * Table: channels
 * - channel_id (text, primary key)
 * - last_valid_amount (text, default '0')
 * - last_finalized_amount (text, default '0')
 * - created_at (timestamptz)
 * - last_modified (timestamptz)
 * - last_update_time (bigint)
 * - last_finalization_time (bigint)
 * - metadata (jsonb)
 * 
 * Table: claim_history
 * - id (bigserial, primary key)
 * - channel_id (text, foreign key)
 * - amount (text)
 * - signature (text)
 * - public_key (text)
 * - signer (text)
 * - timestamp (bigint)
 * - created_at (timestamptz)
 */

const { createClient } = require('@supabase/supabase-js');
const config = require('../../config');

/**
 * Supabase PostgreSQL storage for payment channels
 */
class ChannelStore {
  constructor() {
    this.supabase = null;
    this.initialized = false;
  }
  
  /**
   * Initialize the Supabase client
   */
  async initialize() {
    if (this.initialized) return;
    
    try {
      const supabaseUrl = config.supabase.url;
      const supabaseKey = config.supabase.serviceRoleKey || config.supabase.anonKey;
      
      if (!supabaseUrl || !supabaseKey) {
        throw new Error('Supabase URL and key must be configured in environment variables');
      }
      
      this.supabase = createClient(supabaseUrl, supabaseKey);
      
      // Test connection by checking if tables exist
      const { data, error } = await this.supabase
        .from('channels')
        .select('count')
        .limit(1);
      
      if (error && error.code !== 'PGRST116') { // PGRST116 = no rows returned, which is fine
        console.warn('⚠️  Database connection issue:', error.message);
      }
      
      this.initialized = true;
      console.log('✓ Connected to Supabase PostgreSQL');
    } catch (error) {
      console.error('Error initializing Supabase store:', error);
      throw error;
    }
  }
  
  /**
   * Create or update channel data
   */
  async updateChannel(channelId, data) {
    await this.initialize();
    
    const now = Date.now();
    const updateData = {
      channel_id: channelId,
      last_modified: new Date().toISOString(),
      last_update_time: now,
      ...this._convertToSnakeCase(data),
    };
    
    const { data: result, error } = await this.supabase
      .from('channels')
      .upsert(updateData, { onConflict: 'channel_id' })
      .select()
      .single();
    
    if (error) {
      console.error('Error updating channel:', error);
      throw error;
    }
    
    return this._convertToCamelCase(result);
  }
  
  /**
   * Get channel data
   */
  async getChannelData(channelId) {
    await this.initialize();
    
    const { data, error } = await this.supabase
      .from('channels')
      .select('*')
      .eq('channel_id', channelId)
      .single();
    
    if (error) {
      if (error.code === 'PGRST116') { // No rows returned
        return null;
      }
      console.error('Error getting channel data:', error);
      throw error;
    }
    
    return data ? this._convertToCamelCase(data) : null;
  }
  
  /**
   * Get all channels
   */
  async getAllChannels() {
    await this.initialize();
    
    const { data, error } = await this.supabase
      .from('channels')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) {
      console.error('Error getting all channels:', error);
      throw error;
    }
    
    return data.map(channel => this._convertToCamelCase(channel));
  }
  
  /**
   * Delete channel data
   */
  async deleteChannel(channelId) {
    await this.initialize();
    
    // Delete claim history first (foreign key constraint)
    await this.supabase
      .from('claim_history')
      .delete()
      .eq('channel_id', channelId);
    
    // Delete channel
    const { error } = await this.supabase
      .from('channels')
      .delete()
      .eq('channel_id', channelId);
    
    if (error) {
      console.error('Error deleting channel:', error);
      throw error;
    }
  }
  
  /**
   * Get the last valid amount for a channel
   */
  async getLastValidAmount(channelId) {
    await this.initialize();
    
    const { data, error } = await this.supabase
      .from('channels')
      .select('last_valid_amount')
      .eq('channel_id', channelId)
      .single();
    
    if (error || !data) {
      return '0';
    }
    
    return data.last_valid_amount || '0';
  }
  
  /**
   * Get the last finalized amount (actually claimed on-chain)
   */
  async getLastFinalizedAmount(channelId) {
    await this.initialize();
    
    const { data, error } = await this.supabase
      .from('channels')
      .select('last_finalized_amount')
      .eq('channel_id', channelId)
      .single();
    
    if (error || !data) {
      return '0';
    }
    
    return data.last_finalized_amount || '0';
  }
  
  /**
   * Update finalized amount after on-chain claim
   */
  async updateFinalizedAmount(channelId, amount) {
    await this.initialize();
    
    const now = Date.now();
    const { data, error } = await this.supabase
      .from('channels')
      .update({
        last_finalized_amount: amount,
        last_finalization_time: now,
        last_modified: new Date().toISOString(),
      })
      .eq('channel_id', channelId)
      .select()
      .single();
    
    if (error) {
      console.error('Error updating finalized amount:', error);
      throw error;
    }
    
    return this._convertToCamelCase(data);
  }
  
  /**
   * Add a claim to history
   */
  async addClaimToHistory(channelId, claim) {
    await this.initialize();
    
    const claimRecord = {
      channel_id: channelId,
      amount: claim.amount,
      signature: claim.signature,
      public_key: claim.publicKey,
      signer: claim.signer,
      timestamp: claim.timestamp || Date.now(),
      created_at: new Date().toISOString(),
    };
    
    const { error } = await this.supabase
      .from('claim_history')
      .insert(claimRecord);
    
    if (error) {
      console.error('Error adding claim to history:', error);
      throw error;
    }
    
    // Clean up old claims if exceeding limit
    await this._pruneClaimHistory(channelId, 1000);
  }
  
  /**
   * Prune old claim history to keep only recent N claims
   */
  async _pruneClaimHistory(channelId, maxClaims) {
    const { data, error } = await this.supabase
      .from('claim_history')
      .select('id')
      .eq('channel_id', channelId)
      .order('timestamp', { ascending: false })
      .range(maxClaims, maxClaims + 1000);
    
    if (error || !data || data.length === 0) {
      return;
    }
    
    const idsToDelete = data.map(row => row.id);
    
    await this.supabase
      .from('claim_history')
      .delete()
      .in('id', idsToDelete);
  }
  
  /**
   * Get recent claims within a time window
   */
  async getRecentClaims(channelId, timeWindowMs = 60000) {
    await this.initialize();
    
    const cutoff = Date.now() - timeWindowMs;
    
    const { data, error } = await this.supabase
      .from('claim_history')
      .select('*')
      .eq('channel_id', channelId)
      .gte('timestamp', cutoff)
      .order('timestamp', { ascending: false });
    
    if (error) {
      console.error('Error getting recent claims:', error);
      return [];
    }
    
    return data.map(claim => this._convertToCamelCase(claim));
  }
  
  /**
   * Get full claim history for a channel
   */
  async getClaimHistory(channelId) {
    await this.initialize();
    
    const { data, error } = await this.supabase
      .from('claim_history')
      .select('*')
      .eq('channel_id', channelId)
      .order('timestamp', { ascending: false })
      .limit(1000);
    
    if (error) {
      console.error('Error getting claim history:', error);
      return [];
    }
    
    return data.map(claim => this._convertToCamelCase(claim));
  }
  
  /**
   * Get channel statistics
   */
  async getChannelStats(channelId) {
    await this.initialize();
    
    const { data: channel, error: channelError } = await this.supabase
      .from('channels')
      .select('*')
      .eq('channel_id', channelId)
      .single();
    
    if (channelError || !channel) {
      return null;
    }
    
    const { count } = await this.supabase
      .from('claim_history')
      .select('*', { count: 'exact', head: true })
      .eq('channel_id', channelId);
    
    const lastValid = BigInt(channel.last_valid_amount || '0');
    const lastFinalized = BigInt(channel.last_finalized_amount || '0');
    const unclaimed = lastValid - lastFinalized;
    
    return {
      channelId: channel.channel_id,
      lastValidAmount: channel.last_valid_amount,
      lastValidXRP: Number(lastValid) / 1000000,
      lastFinalizedAmount: channel.last_finalized_amount,
      lastFinalizedXRP: Number(lastFinalized) / 1000000,
      unclaimedAmount: unclaimed.toString(),
      unclaimedXRP: Number(unclaimed) / 1000000,
      totalClaims: count || 0,
      lastUpdateTime: channel.last_update_time,
      lastFinalizationTime: channel.last_finalization_time,
      createdAt: new Date(channel.created_at).getTime(),
    };
  }
  
  /**
   * Initialize a new channel in the store
   */
  async initializeChannel(channelId, metadata = {}) {
    await this.initialize();
    
    const channelData = {
      channel_id: channelId,
      last_valid_amount: '0',
      last_finalized_amount: '0',
      created_at: new Date().toISOString(),
      last_modified: new Date().toISOString(),
      metadata: metadata,
    };
    
    const { data, error } = await this.supabase
      .from('channels')
      .upsert(channelData, { onConflict: 'channel_id' })
      .select()
      .single();
    
    if (error) {
      console.error('Error initializing channel:', error);
      throw error;
    }
    
    console.log(`✓ Initialized channel ${channelId} in database`);
    
    return this._convertToCamelCase(data);
  }
  
  /**
   * Check if channel exists in store
   */
  async hasChannel(channelId) {
    await this.initialize();
    
    const { data, error } = await this.supabase
      .from('channels')
      .select('channel_id')
      .eq('channel_id', channelId)
      .single();
    
    return !error && data !== null;
  }
  
  /**
   * Clear all data (use with caution!)
   */
  async clearAll() {
    await this.initialize();
    
    await this.supabase.from('claim_history').delete().neq('id', 0);
    await this.supabase.from('channels').delete().neq('channel_id', '');
    
    console.log('✓ Cleared all channel data from database');
  }
  
  /**
   * Convert snake_case database fields to camelCase
   */
  _convertToCamelCase(obj) {
    const converted = {};
    for (const [key, value] of Object.entries(obj)) {
      const camelKey = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
      converted[camelKey] = value;
    }
    return converted;
  }
  
  /**
   * Convert camelCase fields to snake_case for database
   */
  _convertToSnakeCase(obj) {
    const converted = {};
    for (const [key, value] of Object.entries(obj)) {
      const snakeKey = key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
      converted[snakeKey] = value;
    }
    return converted;
  }
}

// Singleton instance
let storeInstance = null;

/**
 * Get the singleton channel store instance
 */
function getChannelStore(storePath) {
  if (!storeInstance) {
    storeInstance = new ChannelStore(storePath);
  }
  return storeInstance;
}

/**
 * Reset the store instance (mainly for testing)
 */
function resetChannelStore() {
  storeInstance = null;
}

module.exports = {
  ChannelStore,
  getChannelStore,
  resetChannelStore,
};

