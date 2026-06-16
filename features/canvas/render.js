import { currentEdges, currentGraph, currentNodes } from "../../editor/selectors.js";
import { displayValue, edgeDisplayLabel, escapeAttribute, escapeHtml } from "../../ui/format.js";
export const NODE_LABELS = {
  process:["P","工序"],inspection:["Q","品質檢驗"],inventory:["I","庫存"],
  supplier:["S","供應來源"],customer:["C","客戶需求"]
};

export function customDefinitions(project) {
  return (project?.propertyDefinitions || []).filter((definition)=>!definition.system && definition.active !== false)
    .map((definition)=>({...definition,label:definition.name || definition.key}));
}
export function flattenNodeFields(node,definitions) {
  const rates=(node.qualityControls||[]).map((item)=>Number(item.defectRate||0));
  return {...node.vsm,...Object.fromEntries(definitions.map((definition)=>[
    definition.key,node.propertyValues[definition.id]
  ])),machineCount:node.machine.count,machineUtilization:node.machine.utilization,
  machineStopped:node.machine.status==="stopped",requiredLabor:node.labor.required,
  actualLabor:node.labor.actual,defectRate:rates.length?Math.max(...rates):0,
  qualityControlCount:(node.qualityControls||[]).length};
}

export function renderNodeCard(node, selectedFields, state, domain = {}) {
  const [mark,typeLabel]=NODE_LABELS[node.type] || NODE_LABELS.process;
  const definitions=(state.project?.propertyDefinitions || []).filter((definition)=>definition.active !== false);
  const computed=domain.evaluateFields?.(
    flattenNodeFields(node,definitions),definitions,state.project.projectParameters
  ) || {values:{},errors:{}};
  const metrics=[];
  for(const definition of cardPropertyDefinitions(state.project)){
    if(selectedFields.size && !selectedFields.has(definition.id) && !selectedFields.has(definition.key) && !selectedFields.has(`custom:${definition.key}`))continue;
    if(domain.isFieldVisible && !domain.isFieldVisible(definition,computed.values,state.project.projectParameters))continue;
    metrics.push([definition.name || definition.key,computed.errors[definition.key] || displayPropertyValue(node,definition,computed.values)]);
  }
  if(!metrics.length)metrics.push(["狀態",node.status==="active"?"運行中":"暫停"]);
  return `<article class="node-card ${escapeAttribute(node.type)} ${state.selectedNodeIds.has(node.id)?"selected":""}"
    data-node-id="${escapeAttribute(node.id)}" style="left:${node.position.x}px;top:${node.position.y}px">
    <span class="port input" data-port="input" title="輸入"></span><header class="node-header">
    <span class="node-type-mark">${mark}</span><span class="node-title"><strong>${escapeHtml(node.name)}</strong>
    <span>${escapeHtml(node.code || typeLabel)}${node.department?` / ${escapeHtml(node.department)}`:""}</span></span>
    <span class="node-status ${escapeAttribute(node.status)}"></span></header><div class="node-body">
    ${metrics.slice(0,8).map(([label,value])=>`<div class="node-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`).join("")}</div>
    <button class="node-subflow" data-action="${node.subflowId?"open-subflow":"create-subflow"}">${node.subflowId?"進入子流程 →":"＋ 建立子流程"}</button>
    <span class="port output" data-port="output" title="輸出"></span></article>`;
}

export function nodeHeight(state) {
  const count=cardPropertyDefinitions(state.project);
  return 62+Math.max(1,Math.ceil(Math.min(count.length,8)/2))*48+42;
}
export function edgePath(start,end,rework=false) {
  if(rework || end.x<start.x){const lift=Math.max(90,Math.abs(end.y-start.y)/2+60);
    return `M ${start.x} ${start.y} C ${start.x+80} ${start.y-lift}, ${end.x-80} ${end.y-lift}, ${end.x} ${end.y}`;}
  const control=Math.max(80,(end.x-start.x)*.45);
  return `M ${start.x} ${start.y} C ${start.x+control} ${start.y}, ${end.x-control} ${end.y}, ${end.x} ${end.y}`;
}
export function fallbackPortCenter(node,portType,state) {
  return {x:node.position.x+(portType==="output"?250:0),y:node.position.y+nodeHeight(state)/2};
}
export function findNodeCard(nodeId,elements) {
  return [...(elements["node-layer"]?.querySelectorAll?.("[data-node-id]") || [])]
    .find((card)=>card.dataset.nodeId===String(nodeId)) || null;
}
export function getPortCenter(nodeId,portType,state,elements,geometry) {
  const card=findNodeCard(nodeId,elements),port=card?.querySelector?.(`.port.${portType}`);
  if(!card || !port)return null;
  const portRect=port.getBoundingClientRect(),worldRect=elements["canvas-world"].getBoundingClientRect();
  return geometry.screenRectCenterToWorld({left:portRect.left,top:portRect.top,width:portRect.width,height:portRect.height},
    {left:worldRect.left,top:worldRect.top},state.viewport.zoom);
}
function edgePoints(edge,state,elements,geometry) {
  const source=state.project.nodes.find((node)=>node.id===edge.source);
  const target=state.project.nodes.find((node)=>node.id===edge.target);
  if(!source || !target)return null;
  const sourcePort=getPortCenter(source.id,"output",state,elements,geometry)||fallbackPortCenter(source,"output",state);
  const targetPort=getPortCenter(target.id,"input",state,elements,geometry)||fallbackPortCenter(target,"input",state);
  return geometry.connectPortCenters(sourcePort,targetPort);
}
export function renderEdge(edge,state,elements,geometry) {
  const points=edgePoints(edge,state,elements,geometry); if(!points)return "";
  const midpoint={x:(points.start.x+points.end.x)/2,y:(points.start.y+points.end.y)/2};
  return `<path class="flow-edge ${edge.type==="rework"?"rework":""} ${state.selectedEdgeId===edge.id?"selected":""}"
    data-edge-id="${escapeAttribute(edge.id)}" d="${edgePath(points.start,points.end,edge.type==="rework")}"></path>
    <text class="edge-label" x="${midpoint.x}" y="${midpoint.y-7}">${escapeHtml(edgeDisplayLabel(edge))}</text>`;
}
export function renderEdgeArrow(edge,state,elements,geometry) {
  const points=edgePoints(edge,state,elements,geometry); if(!points)return "";
  const arrow=`<polygon class="edge-arrowhead ${edge.type==="rework"?"rework":""} ${state.selectedEdgeId===edge.id?"selected":""}"
    points="${geometry.arrowHeadPoints(points.start,points.end)}"></polygon>`;
  if(state.selectedEdgeId!==edge.id)return arrow;
  return `${arrow}<circle class="edge-handle source" data-edge-id="${escapeAttribute(edge.id)}" data-edge-endpoint="source"
    cx="${points.start.x}" cy="${points.start.y}" r="10"></circle>
    <circle class="edge-handle target" data-edge-id="${escapeAttribute(edge.id)}" data-edge-endpoint="target"
    cx="${points.end.x}" cy="${points.end.y}" r="10"></circle>`;
}
export function applyViewport(state,elements) {
  elements["canvas-world"].style.transform=`translate(${state.viewport.x}px, ${state.viewport.y}px) scale(${state.viewport.zoom})`;
  elements["zoom-label"].textContent=`${Math.round(state.viewport.zoom*100)}%`;
  const size=24*state.viewport.zoom;
  elements["canvas-viewport"].style.backgroundSize=`${size}px ${size}px`;
  elements["canvas-viewport"].style.backgroundPosition=`${state.viewport.x}px ${state.viewport.y}px`;
}
export function drawMinimap(state,elements) {
  const canvas=elements.minimap,context=canvas?.getContext?.("2d"),nodes=currentNodes(state);
  if(!context)return; context.clearRect(0,0,canvas.width,canvas.height);context.fillStyle="#080d17";context.fillRect(0,0,canvas.width,canvas.height);
  if(!nodes.length)return;
  const scale=Math.min((canvas.width-16)/Math.max(...nodes.map((node)=>node.position.x+250),1000),
    (canvas.height-16)/Math.max(...nodes.map((node)=>node.position.y+180),600));
  for(const edge of currentEdges(state)){const source=nodes.find((node)=>node.id===edge.source),target=nodes.find((node)=>node.id===edge.target);
    if(!source||!target)continue;context.strokeStyle=edge.type==="rework"?"#fb7185":"#475569";context.beginPath();
    context.moveTo(8+(source.position.x+125)*scale,8+(source.position.y+70)*scale);
    context.lineTo(8+(target.position.x+125)*scale,8+(target.position.y+70)*scale);context.stroke();}
  for(const node of nodes){context.fillStyle=state.selectedNodeIds.has(node.id)?"#34d399":"#334155";
    context.fillRect(8+node.position.x*scale,8+node.position.y*scale,250*scale,110*scale);}
}
export function redrawEdgesFromDom(state,elements,geometry) {
  const virtual=currentNodes(state).map((node)=>{const card=findNodeCard(node.id,elements);
    return card?{...node,position:{x:parseFloat(card.style.left),y:parseFloat(card.style.top)}}:node;});
  const next={...state,project:{...state.project,nodes:state.project.nodes.map((node)=>virtual.find((item)=>item.id===node.id)||node)}};
  elements["edge-paths"].innerHTML=currentEdges(next).map((edge)=>renderEdge(edge,next,elements,geometry)).join("");
  elements["edge-arrowheads"].innerHTML=currentEdges(next).map((edge)=>renderEdgeArrow(edge,next,elements,geometry)).join("");
}
export function renderCanvas(state,elements,geometry,domain={}) {
  if(!state?.project || !elements["node-layer"])return;
  elements["graph-title"].textContent=currentGraph(state)?.name || "流程";
  const selected=new Set(state.project.displayPreferences.fields || []);
  elements["node-layer"].innerHTML=currentNodes(state).map((node)=>renderNodeCard(node,selected,state,domain)).join("");
  elements["edge-paths"].innerHTML=currentEdges(state).map((edge)=>renderEdge(edge,state,elements,geometry)).join("");
  elements["edge-arrowheads"].innerHTML=currentEdges(state).map((edge)=>renderEdgeArrow(edge,state,elements,geometry)).join("");
  applyViewport(state,elements);drawMinimap(state,elements);
}

export function cardPropertyDefinitions(project) {
  return [...(project?.propertyDefinitions || [])]
    .filter((definition)=>definition.active !== false && definition.display?.card === true)
    .sort((a,b)=>(a.order || 0)-(b.order || 0))
    .slice(0,8);
}

function displayPropertyValue(node,definition,computedValues) {
  if(definition.type === "formula") return displayValue(computedValues[definition.key]);
  const value = definition.system ? getPath(node,definition.path) : node.propertyValues?.[definition.id];
  if(definition.type === "attachment") return Array.isArray(value) ? `${value.length} 個附件` : "—";
  const unit = definition.config?.unit ? ` ${definition.config.unit}` : "";
  return `${displayValue(value)}${unit}`;
}

function getPath(object,path) {
  return String(path || "").split(".").reduce((value,key)=>value?.[key],object);
}
