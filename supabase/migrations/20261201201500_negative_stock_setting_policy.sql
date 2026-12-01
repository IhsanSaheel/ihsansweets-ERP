do $migration$
declare v_def text; v_old text; v_new text;
begin
 select pg_get_functiondef('private.etihad_create_sale_legacy(uuid,text,jsonb,numeric,numeric,numeric,numeric,text)'::regprocedure) into v_def;
 v_old := 'if v_current < v_qty then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_item->>''name'',''product''), v_current, v_qty; end if;';
 v_new := 'if v_current < v_qty and coalesce((select nullif(data->>''allowNegativeStock'','''')::boolean from public.etihad_records where org_id=p_org_id and collection=''mberp_inventory_settings'' and record_id=''default'' limit 1),true)=false then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_item->>''name'',''product''), v_current, v_qty; end if;';
 if position(v_old in v_def)=0 then
  v_old := 'if v_current < v_qty and coalesce((select nullif(data->>''allowNegativeStock'','''')::boolean from public.etihad_records where org_id=p_org_id and collection=''mberp_inventory_settings'' and record_id=''default'' limit 1),true)=false then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_item->>''name'',''product''), v_current, v_qty; end if;';
  if position(v_old in v_def)=0 then raise exception 'Sale stock policy clause not found'; end if;
 else
  v_def := replace(v_def,v_old,v_new);
 end if;
 execute v_def;

 select pg_get_functiondef('private.etihad_edit_sale(uuid,text,jsonb,numeric,numeric,text,text,numeric,text,numeric,numeric,text)'::regprocedure) into v_def;
 v_old := 'if v_current < v_qty then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_new_item->>''name'',''product''), v_current, v_qty; end if;';
 v_new := 'if v_current < v_qty and coalesce((select nullif(data->>''allowNegativeStock'','''')::boolean from public.etihad_records where org_id=p_org_id and collection=''mberp_inventory_settings'' and record_id=''default'' limit 1),true)=false then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_new_item->>''name'',''product''), v_current, v_qty; end if;';
 if position(v_old in v_def)>0 then
  v_def := replace(v_def,v_old,v_new);
 elsif position(v_new in v_def)=0 then
  raise exception 'Sale edit stock policy clause not found';
 end if;
 execute v_def;
end
$migration$;