do $migration$
declare v_def text; v_old text; v_new text;
begin
 select pg_get_functiondef('public.etihad_set_record_branch_ids()'::regprocedure) into v_def;
 v_old := 'when ''mberp_brand_settings'' then v_branch_ids:=array[]::text[];';
 v_new := 'when ''mberp_brand_settings'' then v_branch_ids:=array[]::text[];'||E'\n  when ''mberp_inventory_settings'' then v_branch_ids:=array[]::text[];';
 if position(v_old in v_def)=0 then
  v_old := 'when ''mberp_inventory_settings'' then v_branch_ids:=array[]::text[];';
  if position(v_old in v_def)=0 then raise exception 'Global settings branch policy marker not found'; end if;
 else
  v_def := replace(v_def,v_old,v_new);
 end if;
 v_old := '''mberp_brand_settings'',''mberp_product_taxes'')';
 v_new := '''mberp_brand_settings'',''mberp_inventory_settings'',''mberp_product_taxes'')';
 if position(v_old in v_def)>0 then v_def:=replace(v_def,v_old,v_new); end if;
 execute v_def;
end
$migration$;