do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  select pg_get_functiondef('private.etihad_create_sale_legacy(uuid,text,jsonb,numeric,numeric,numeric,numeric,text)'::regprocedure)
    into v_def;
  v_old := '-- Negative inventory is permitted for this demo/POS workflow.';
  v_new := 'if v_current < v_qty then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_item->>''name'',''product''), v_current, v_qty; end if;';
  if position(v_old in v_def) = 0 then
    raise exception 'Expected sale stock policy marker was not found; migration stopped without changes';
  end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;

  select pg_get_functiondef('private.etihad_edit_sale(uuid,text,jsonb,numeric,numeric,text,text,numeric,text,numeric,numeric,text)'::regprocedure)
    into v_def;
  v_old := '-- Negative inventory is permitted; product quantity remains the authoritative balance.';
  v_new := 'if v_current < v_qty then raise exception ''Insufficient stock for %: available %, requested %'', coalesce(v_new_item->>''name'',''product''), v_current, v_qty; end if;';
  if position(v_old in v_def) = 0 then
    raise exception 'Expected invoice-edit stock policy marker was not found; migration stopped without changes';
  end if;
  v_def := replace(v_def, v_old, v_new);
  execute v_def;
end
$migration$;