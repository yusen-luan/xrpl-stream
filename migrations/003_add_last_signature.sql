-- Quick fix: Add last_signature column if it doesn't exist
-- Run this in Supabase SQL Editor

-- Add the column if missing
DO $$ 
BEGIN
    IF NOT EXISTS (
        SELECT 1 
        FROM information_schema.columns 
        WHERE table_name = 'channels' 
        AND column_name = 'last_signature'
    ) THEN
        ALTER TABLE channels ADD COLUMN last_signature TEXT;
        COMMENT ON COLUMN channels.last_signature IS 'Last validated signature for replay attack prevention';
        
        RAISE NOTICE 'Added last_signature column to channels table';
    ELSE
        RAISE NOTICE 'last_signature column already exists';
    END IF;
END $$;

-- Verify the schema
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'channels' 
ORDER BY ordinal_position;
