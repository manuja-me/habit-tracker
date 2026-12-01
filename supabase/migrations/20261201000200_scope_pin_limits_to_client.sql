BEGIN;

-- Combine the IP and account for the second budget so one source cannot lock
-- the same account for other networks. Keep the existing IP-wide bucket.
CREATE OR REPLACE FUNCTION public.reserve_pin_attempt(client_key TEXT, account_key TEXT DEFAULT NULL)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    requested_at TIMESTAMPTZ := clock_timestamp();
    bucket TEXT;
    duration INTERVAL;
    attempt_limit INTEGER;
    deadline TIMESTAMPTZ;
    bucket_number INTEGER;
BEGIN
    FOR bucket_number IN 1..2 LOOP
        IF bucket_number = 1 THEN
            bucket := 'pin-v2:ip:' || client_key;
            duration := INTERVAL '1 minute';
            attempt_limit := 30;
        ELSIF account_key IS NOT NULL THEN
            bucket := 'pin-v3:account-client:' || client_key || ':' || account_key;
            duration := INTERVAL '15 minutes';
            attempt_limit := 10;
        ELSE
            EXIT;
        END IF;

        INSERT INTO public.auth_rate_limits AS limits (key, count, locked_until, last_attempt)
        VALUES (bucket, 1, requested_at + duration, requested_at)
        ON CONFLICT (key) DO UPDATE SET
            count = CASE WHEN limits.locked_until <= requested_at THEN 1 ELSE limits.count + 1 END,
            locked_until = CASE WHEN limits.locked_until <= requested_at THEN EXCLUDED.locked_until ELSE limits.locked_until END,
            last_attempt = GREATEST(limits.last_attempt, requested_at)
        WHERE limits.locked_until <= requested_at OR limits.count < attempt_limit;

        IF NOT FOUND THEN
            SELECT limits.locked_until INTO deadline
            FROM public.auth_rate_limits AS limits WHERE limits.key = bucket;
            RETURN GREATEST(1, CEIL(EXTRACT(EPOCH FROM deadline - requested_at))::INTEGER);
        END IF;
    END LOOP;

    RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_pin_attempt(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_pin_attempt(TEXT, TEXT) TO service_role;

COMMIT;
