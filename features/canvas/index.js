import { currentEdges, currentGraph, currentNodes } from "../../editor/selectors.js";
import { clamp, escapeAttribute, escapeHtml } from "../../ui/format.js";
import { createCanvasInteractions } from "./interactions.js";
import {
  applyViewport, NODE_LABELS, nodeHeight, renderCanvas
} from "./render.js";

export function createCanvasFeature(dependencies = {}) {
  const {
    store, elements = {}, model = {}, geometry = {}, domain = {}, toast = () => {},
    document: documentRef = globalThis.document, window: windowRef = globalThis.window
  } = dependencies;
  const interactions=createCanvasInteractions({...dependencies,document:documentRef,window:windowRef});
  const controller=new AbortController(),on=(target,type,listener)=>
    target?.addEventListener?.(type,listener,{signal:controller.signal});

  function render(state=store?.getState?.()) {
    if(!state?.project)return;
    renderBreadcrumbs(state);renderFieldMenu(state);renderCanvas(state,elements,geometry,domain);setViewMode(state.viewMode,false,state);
    documentRef?.querySelectorAll?.("[data-edge-type]").forEach((button)=>
      button.classList.toggle("active",button.dataset.edgeType===state.edgeType));
  }
  function renderBreadcrumbs(state) {
    const crumbs=[];let graph=currentGraph(state);
    while(graph){const parent=graph.parentNodeId?state.project.nodes.find((node)=>node.id===graph.parentNodeId):null;
      crumbs.unshift({id:graph.id,name:graph.kind==="main"?"主流程":parent?.name || graph.name});
      if(!parent)break;graph=state.project.graphs.find((item)=>item.id===parent.graphId);}
    elements.breadcrumbs.innerHTML=crumbs.map((crumb,index)=>
      `${index?'<span class="breadcrumb-separator">/</span>':""}<button class="breadcrumb ${index===crumbs.length-1?"current":""}"
      data-graph-id="${escapeAttribute(crumb.id)}">${escapeHtml(crumb.name)}</button>`).join("");
  }
  function renderFieldMenu(state) {
    const selected=new Set(state.project.displayPreferences.fields || []);
    const fields=(state.project.propertyDefinitions || [])
      .filter((definition)=>definition.active !== false)
      .sort((a,b)=>(a.order || 0)-(b.order || 0))
      .map((definition)=>[definition.id,definition.name || definition.key]);
    elements["field-display-menu"].innerHTML=fields.map(([key,label])=>
      `<label><input type="checkbox" value="${escapeAttribute(key)}" ${selected.has(key)?"checked":""}>${escapeHtml(label)}</label>`).join("");
  }
  function setViewMode(mode,update=true,state=store.getState()) {
    if(update)store.updateEphemeral({viewMode:mode});
    const canvasMode=mode==="canvas";elements["canvas-viewport"].hidden=!canvasMode;elements["table-view"].hidden=canvasMode;
    documentRef?.querySelector?.(".canvas-panel")?.classList.toggle("table-mode",!canvasMode);
    const canvasModeElement=documentRef?.querySelector?.(".canvas-mode");if(canvasModeElement)canvasModeElement.hidden=!canvasMode;
    elements["auto-layout-button"].hidden=!canvasMode;elements["fit-view-button"].hidden=!canvasMode;
    documentRef?.querySelectorAll?.("[data-view-mode]").forEach((button)=>button.classList.toggle("active",button.dataset.viewMode===mode));
  }
  function createCanvasNode(type) {
    const state=store.getState(),rect=elements["canvas-viewport"].getBoundingClientRect();
    const center={
      x:(elements["canvas-viewport"].clientWidth/2-state.viewport.x)/state.viewport.zoom,
      y:(elements["canvas-viewport"].clientHeight/2-state.viewport.y)/state.viewport.zoom
    };
    const count=currentNodes(state).length+1;let id;
    store.transact("新增工序",(draft)=>{const next=model.addNode(draft,state.currentGraphId,{type,
      name:`${NODE_LABELS[type]?.[1]||"工序"} ${count}`,code:`${NODE_LABELS[type]?.[0]||"P"}${count}`,
      position:{x:Math.max(20,center.x-125),y:Math.max(20,center.y-80)}});id=next.nodes.at(-1).id;return next;});
    store.updateEphemeral({selectedNodeIds:new Set([id]),selectedEdgeId:null});
  }
  function fitView() {
    const state=store.getState(),nodes=currentNodes(state);
    if(!nodes.length){store.updateEphemeral({viewport:{x:40,y:30,zoom:1}});
      applyViewport(store.getState(),elements);return;}
    const minX=Math.min(...nodes.map((node)=>node.position.x)),minY=Math.min(...nodes.map((node)=>node.position.y));
    const maxX=Math.max(...nodes.map((node)=>node.position.x+250)),maxY=Math.max(...nodes.map((node)=>node.position.y+nodeHeight(state)));
    const width=elements["canvas-viewport"].clientWidth,height=elements["canvas-viewport"].clientHeight;
    const zoom=clamp(Math.min((width-120)/(maxX-minX),(height-120)/(maxY-minY)),.35,1.1);
    store.updateEphemeral({viewport:{zoom,x:(width-(maxX-minX)*zoom)/2-minX*zoom,y:(height-(maxY-minY)*zoom)/2-minY*zoom}});
    applyViewport(store.getState(),elements);
  }
  function autoLayout() {
    const state=store.getState(),nodes=currentNodes(state);if(!nodes.length)return;
    const levels=calculateLevels(nodes,currentEdges(state).filter((edge)=>edge.type!=="rework")),grouped=new Map();
    for(const node of nodes){const level=levels.get(node.id)||0;if(!grouped.has(level))grouped.set(level,[]);grouped.get(level).push(node);}
    store.transact("自動排列",(draft)=>{let next=draft;for(const[level,items]of grouped)items.forEach((node,index)=>{
      next=model.updateNode(next,node.id,{position:{x:100+level*340,y:100+index*250}});});return next;});
    fitView();
  }
  function editProjectParameters() {
    const state=store.getState(),current=state.project.projectParameters;
    const demand=windowRef.prompt("每日需求量",current.demand);if(demand===null)return;
    const targetYield=windowRef.prompt("目標良率（%）",current.targetYield);if(targetYield===null)return;
    const shiftMinutes=windowRef.prompt("每班可用工時（分鐘）",current.shiftMinutes);if(shiftMinutes===null)return;
    const quantityUnit=windowRef.prompt("數量單位",current.quantityUnit);if(quantityUnit===null)return;
    const timeUnit=windowRef.prompt("時間單位",current.timeUnit);if(timeUnit===null)return;
    store.transact("編輯專案參數",(draft)=>{draft.projectParameters={...draft.projectParameters,demand:Number(demand||0),
      targetYield:Number(targetYield||0),shiftMinutes:Number(shiftMinutes||0),quantityUnit:quantityUnit||"件",timeUnit:timeUnit||"分鐘"};});
  }
  function bind() {
    interactions.bind();
    documentRef?.querySelectorAll?.("[data-add-node]").forEach((button)=>on(button,"click",()=>createCanvasNode(button.dataset.addNode)));
    documentRef?.querySelectorAll?.("[data-edge-type]").forEach((button)=>on(button,"click",()=>store.updateEphemeral({edgeType:button.dataset.edgeType})));
    documentRef?.querySelectorAll?.("[data-view-mode]").forEach((button)=>on(button,"click",()=>setViewMode(button.dataset.viewMode)));
    on(elements.breadcrumbs,"click",(event)=>{const id=event.target.closest("[data-graph-id]")?.dataset.graphId;
      if(id){store.updateEphemeral({currentGraphId:id,selectedNodeIds:new Set(),selectedEdgeId:null,viewport:{x:40,y:30,zoom:1}});fitView();}});
    on(elements["field-display-button"],"click",()=>elements["field-display-menu"].hidden=!elements["field-display-menu"].hidden);
    on(elements["field-display-menu"],"change",()=>{const fields=[...elements["field-display-menu"].querySelectorAll("input:checked")].map((input)=>input.value);
      store.transact("顯示欄位",(draft)=>{draft.displayPreferences.fields=fields;});});
    on(elements["auto-layout-button"],"click",autoLayout);on(elements["fit-view-button"],"click",fitView);
    on(elements["project-settings-button"],"click",editProjectParameters);
    on(documentRef,"click",(event)=>{if(!event.target.closest(".popover-anchor"))elements["field-display-menu"].hidden=true;});
  }
  return {bind,render,destroy(){controller.abort();interactions.destroy();},renderBreadcrumbs,renderFieldMenu,
    setViewMode,fitView,autoLayout,editProjectParameters};
}
function calculateLevels(nodes,edges){const levels=new Map(nodes.map((node)=>[node.id,0])),incoming=new Map(nodes.map((node)=>[node.id,0])),
  adjacency=new Map(nodes.map((node)=>[node.id,[]]));for(const edge of edges){adjacency.get(edge.source)?.push(edge.target);incoming.set(edge.target,(incoming.get(edge.target)||0)+1);}
  const queue=nodes.filter((node)=>incoming.get(node.id)===0).map((node)=>node.id);while(queue.length){const id=queue.shift();for(const target of adjacency.get(id)||[]){
    levels.set(target,Math.max(levels.get(target),levels.get(id)+1));incoming.set(target,incoming.get(target)-1);if(incoming.get(target)===0)queue.push(target);}}return levels;}
