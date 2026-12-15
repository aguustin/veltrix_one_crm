process.env.DATABASE_URL='postgresql://crm_app_user:crm_app_dev@localhost:55432/crm_perf';
Object.assign(process.env,{NODE_ENV:'test',LOG_LEVEL:'silent',REDIS_URL:'redis://localhost:6379/9',OIDC_ISSUER:'http://localhost:4999',OIDC_AUDIENCE:'x',PLATFORM_DIRECTORY_URL:'http://localhost:4999/d',PLATFORM_API_KEY:'k',PLATFORM_EVENTS_SECRET:'0123456789abcdefgh'});
require('reflect-metadata');
const {Test}=require('@nestjs/testing');const {createPrismaClient}=require('@crm/db');
const {CoreModule}=require('./dist/core/core.module');const {CustomersModule}=require('./dist/modules/customers/customers.module');
const {CustomersService}=require('./dist/modules/customers/customers.service');const {AccessModule}=require('./dist/modules/access/access.module');
const {AccessService}=require('./dist/modules/access/access.service');const {AccessAdminService}=require('./dist/modules/access/access-admin.service');
const {SearchService}=require('./dist/modules/search/search.service');const {TenantDb}=require('./dist/core/db/tenant-db');
const {DuplicatesService}=require('./dist/modules/customers/duplicates.service');const {requestContext}=require('./dist/core/context/request-context');
(async()=>{
 const admin=createPrismaClient({url:'postgresql://postgres:postgres@localhost:55432/crm_perf'});
 const org=await admin.organizationRef.findFirst({});const organizationId=org.id;
 const m=await Test.createTestingModule({imports:[CoreModule,AccessModule,CustomersModule]}).compile();await m.init();
 const tdb=m.get(TenantDb);await tdb.run(tx=>m.get(AccessAdminService).ensureTemplates(tx),{organizationId});
 const roles=Object.fromEntries((await admin.role.findMany()).map(r=>[r.key,r.id]));
 const [boss,seller]=await admin.member.findMany({where:{status:'active'},take:2});
 await admin.member.update({where:{id:boss.id},data:{roleId:roles.crm_admin}});await admin.member.update({where:{id:seller.id},data:{roleId:roles.seller}});
 const tag=await admin.tag.findFirst();
 const as=(id,fn)=>requestContext.run({requestId:'t',organizationId,memberId:id,actorType:'member',actorId:id},async()=>{await m.get(AccessService).prepare();return fn()});
 const c=m.get(CustomersService),s=m.get(SearchService);
 const Q=(q)=>()=>c.query({filters:[],sort:[],limit:50,...q});const f=(field,op,value)=>({filters:[{field,op,value}]});
 const cases={todos:Q({}),personas:Q({kind:'person'}),recientes:Q({sort:[{field:'updatedAt',dir:'desc'}]}),estado:Q({kind:'person',...f('relationshipStatus','eq','customer')}),etiqueta:Q(f('tagId','eq',tag.id)),ciudad:Q(f('city','contains','rosar')),responsable:Q(f('ownerId','eq',seller.id)),sinActividad:Q(f('lastInteractionAt','not_within_days','30')),textoComun:Q({q:'ana'}),textoRaro:Q({q:'contacto19999'}),busqueda:()=>s.search('gomez ana'),busquedaCorta:()=>s.search('an'),busquedaTypo:()=>s.search('logistcia')};
 for(const [who,id] of [['admin',boss.id],['vendedor',seller.id]]) for(const [n,fn] of Object.entries(cases)){
  const t=[];let r;for(let i=0;i<20;i++){const a=performance.now();r=await as(id,fn);t.push(performance.now()-a)}
  t.sort((a,b)=>a-b);console.log(who.padEnd(9),n.padEnd(14),'p50',t[10].toFixed(0).padStart(5),'p95',t[18].toFixed(0).padStart(5),'n',r.items.length,r.total??'',r.totalCapped?'+':'');}
 const a=performance.now();const n=await tdb.run(tx=>m.get(DuplicatesService).detectAll(tx),{organizationId,timeoutMs:120000});console.log('duplicados diario',n,(performance.now()-a).toFixed(0),'ms');
 await m.close();await admin.$disconnect();process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
