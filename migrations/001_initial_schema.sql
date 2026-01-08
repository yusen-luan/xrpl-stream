-- Migration: Initial Schema for XRPL Payment Channel Streaming
-- Database: Supabase PostgreSQL
-- Created: January 8, 2026

-- Enable UUID extension if needed
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Create channels table
CREATE TABLE IF NOT EXISTS channels (
  channel_id TEXT PRIMARY KEY,
  last_valid_amount TEXT NOT NULL DEFAULT '0',
  last_finalized_amount TEXT NOT NULL DEFAULT '0',
  last_signature TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_modified TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_update_time BIGINT,
  last_finalization_time BIGINT,
  metadata JSONB DEFAULT '{}'::jsonb
);

-- Create claim_history table
CREATE TABLE IF NOT EXISTS claim_history (
  id BIGSERIAL PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels(channel_id) ON DELETE CASCADE,
  amount TEXT NOT NULL,
  signature TEXT NOT NULL,
  public_key TEXT NOT NULL,
  signer TEXT NOT NULL,
  timestamp BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create indexes for better query performance
CREATE INDEX IF NOT EXISTS idx_claim_history_channel_id ON claim_history(channel_id);
CREATE INDEX IF NOT EXISTS idx_claim_history_timestamp ON claim_history(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_claim_history_channel_timestamp ON claim_history(channel_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_channels_created_at ON channels(created_at DESC);

-- Create a function to automatically update last_modified timestamp
CREATE OR REPLACE FUNCTION update_last_modified()
RETURNS TRIGGER AS $$
BEGIN
  NEW.last_modified = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger to auto-update last_modified on channels table
DROP TRIGGER IF EXISTS trigger_update_channels_last_modified ON channels;
CREATE TRIGGER trigger_update_channels_last_modified
  BEFORE UPDATE ON channels
  FOR EACH ROW
  EXECUTE FUNCTION update_last_modified();

-- Add comments for documentation
COMMENT ON TABLE channels IS 'Stores payment channel state and metadata for XRPL streaming payments';
COMMENT ON TABLE claim_history IS 'Stores historical claims (signatures) for each payment channel';

COMMENT ON COLUMN channels.channel_id IS 'Unique XRPL payment channel ID (hex string)';
COMMENT ON COLUMN channels.last_valid_amount IS 'Highest validated off-chain claim amount in drops';
COMMENT ON COLUMN channels.last_finalized_amount IS 'Last on-chain claimed amount in drops';
COMMENT ON COLUMN channels.last_signature IS 'Last validated signature for replay attack prevention';
COMMENT ON COLUMN channels.last_update_time IS 'Unix timestamp (ms) of last update';
COMMENT ON COLUMN channels.last_finalization_time IS 'Unix timestamp (ms) of last on-chain claim';
COMMENT ON COLUMN channels.metadata IS 'Additional channel metadata (sender address, receiver info, etc.)';

COMMENT ON COLUMN claim_history.channel_id IS 'Reference to parent channel';
COMMENT ON COLUMN claim_history.amount IS 'Claimed amount in drops';
COMMENT ON COLUMN claim_history.signature IS 'Cryptographic signature from sender';
COMMENT ON COLUMN claim_history.public_key IS 'Sender public key used for signature';
COMMENT ON COLUMN claim_history.signer IS 'XRPL address of the signer';
COMMENT ON COLUMN claim_history.timestamp IS 'Unix timestamp (ms) when claim was generated';

-- Optional: Enable Row Level Security (RLS) for Supabase
