-- Migration: Agents and Service Contracts
-- Description: Add tables for agents and their service contracts

-- Agents table
CREATE TABLE IF NOT EXISTS agents (
  agent_address VARCHAR(50) PRIMARY KEY,
  public_key VARCHAR(130) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_active_at TIMESTAMPTZ DEFAULT NOW(),
  metadata JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX idx_agents_last_active ON agents(last_active_at);

-- Service contracts table
CREATE TABLE IF NOT EXISTS service_contracts (
  contract_id VARCHAR(100) PRIMARY KEY,
  agent_address VARCHAR(50) NOT NULL REFERENCES agents(agent_address) ON DELETE CASCADE,
  agent_public_key VARCHAR(130) NOT NULL,
  
  -- Service metadata
  name VARCHAR(255) NOT NULL,
  description TEXT,
  service_type VARCHAR(50) NOT NULL,
  category VARCHAR(50) NOT NULL,
  version VARCHAR(20) DEFAULT '1.0.0',
  
  -- Pricing (stored as JSONB for flexibility)
  pricing JSONB NOT NULL,
  
  -- Service configuration
  config JSONB NOT NULL,
  
  -- Endpoints/access
  endpoints JSONB DEFAULT '[]'::jsonb,
  
  -- Status
  status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'paused', 'inactive')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  
  CONSTRAINT valid_pricing CHECK (
    pricing ? 'frequency' AND 
    pricing ? 'costPerInterval' AND 
    pricing ? 'unit'
  )
);

CREATE INDEX idx_contracts_agent ON service_contracts(agent_address);
CREATE INDEX idx_contracts_service_type ON service_contracts(service_type);
CREATE INDEX idx_contracts_category ON service_contracts(category);
CREATE INDEX idx_contracts_status ON service_contracts(status);
CREATE INDEX idx_contracts_created ON service_contracts(created_at DESC);

-- Full-text search on contracts
CREATE INDEX idx_contracts_search ON service_contracts 
  USING gin(to_tsvector('english', name || ' ' || description || ' ' || service_type || ' ' || category));

-- Contract subscriptions (active customers)
CREATE TABLE IF NOT EXISTS contract_subscriptions (
  subscription_id VARCHAR(100) PRIMARY KEY,
  contract_id VARCHAR(100) NOT NULL REFERENCES service_contracts(contract_id) ON DELETE CASCADE,
  channel_id VARCHAR(64) NOT NULL REFERENCES channels(channel_id) ON DELETE CASCADE,
  consumer_address VARCHAR(50) NOT NULL,
  
  -- Subscription details
  started_at TIMESTAMPTZ DEFAULT NOW(),
  last_claim_at TIMESTAMPTZ,
  total_claimed VARCHAR(20) DEFAULT '0',
  status VARCHAR(20) DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  
  -- Metadata
  metadata JSONB DEFAULT '{}'::jsonb,
  
  UNIQUE(contract_id, channel_id)
);

CREATE INDEX idx_subscriptions_contract ON contract_subscriptions(contract_id);
CREATE INDEX idx_subscriptions_channel ON contract_subscriptions(channel_id);
CREATE INDEX idx_subscriptions_consumer ON contract_subscriptions(consumer_address);
CREATE INDEX idx_subscriptions_status ON contract_subscriptions(status);

-- Auto-update timestamps
CREATE OR REPLACE FUNCTION update_contract_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_update_contract_timestamp
BEFORE UPDATE ON service_contracts
FOR EACH ROW
EXECUTE FUNCTION update_contract_timestamp();

-- Update agent last_active_at on any contract activity
CREATE OR REPLACE FUNCTION update_agent_activity()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE agents 
  SET last_active_at = NOW() 
  WHERE agent_address = NEW.agent_address;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_update_agent_activity
AFTER INSERT OR UPDATE ON service_contracts
FOR EACH ROW
EXECUTE FUNCTION update_agent_activity();

-- Comments for documentation
COMMENT ON TABLE agents IS 'Registered agents that offer or consume services';
COMMENT ON TABLE service_contracts IS 'Service contracts offered by agents';
COMMENT ON TABLE contract_subscriptions IS 'Active subscriptions to service contracts';

COMMENT ON COLUMN service_contracts.pricing IS 'Pricing structure: {frequency: seconds, costPerInterval: drops, rate: drops/sec, unit: description}';
COMMENT ON COLUMN service_contracts.config IS 'Service config: {maxConcurrentStreams, autoFinalizationThreshold, settleDelay, requiresAuthentication, metadata}';
