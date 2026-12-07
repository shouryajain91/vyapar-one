-- Template review results belong to the WhatsApp business account, not to one number:
-- when no number is given, every active endpoint of the client that subscribes to the event gets it.
create or replace function public.enqueue_client_event(p_client uuid, p_number text, p_type text, p_data jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into webhook_deliveries (endpoint_id, client_id, event_type, payload)
  select e.id, e.client_id, p_type,
         jsonb_build_object('type', p_type, 'created_at', now(), 'data', p_data)
  from webhook_endpoints e
  where e.client_id = p_client and e.active and p_type = any (e.events)
    and (p_number is null or e.phone_number_id is null or e.phone_number_id = p_number);
  get diagnostics n = row_count;
  return n;
end $$;
