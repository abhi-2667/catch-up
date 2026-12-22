-- Speed up case-insensitive message search (ILIKE '%q%') with a trigram GIN
-- index instead of scanning the whole Message table on every query.
-- If the hosting provider does not offer pg_trgm, search still works (the
-- index is simply skipped) instead of blocking the deploy.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm unavailable; skipping message trigram index: %', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS "Message_content_trgm_idx"
      ON "Message" USING GIN ("content" gin_trgm_ops);
  END IF;
END
$$;
