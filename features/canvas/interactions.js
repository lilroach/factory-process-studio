import { currentEdges, currentNodes } from "../../editor/selectors.js";
import { clamp } from "../../ui/format.js";
import {
  applyViewport, edgePath, fallbackPortCenter, findNodeCard, getPortCenter,
  redrawEdgesFromDom
} from "./render.js";

export function createCanvasInteractions({
  store, elements = {}, model = {}, geometry = {}, toast = () => {},
  document: documentRef = globalThis.document, window: windowRef = globalThis.window
} = {}) {
  const controller=new AbortController();
  const frame={drag:null,pan:null,connection:null,selection:null,viewport:null};
  const on=(target,type,listener,options={})=>target?.addEventListener?.(type,listener,{...options,signal:controller.signal});
  const screenToWorld=(x,y,state)=>{const rect=elements["canvas-viewport"].getBoundingClientRect();
    return{x:(x-rect.left-state.viewport.x)/state.viewport.zoom,y:(y-rect.top-state.viewport.y)/state.viewport.zoom};};

  function startNodePointer(event) {
    const card=event.target.closest(".node-card"); if(!card)return;
    const state=store.getState(),nodeId=card.dataset.nodeId;
    if(event.target.matches(".port.output")){
      event.preventDefault();
      const node=state.project.nodes.find((item)=>item.id===nodeId);
      const fixed=getPortCenter(nodeId,"output",state,elements,geometry)||fallbackPortCenter(node,"output",state);
      frame.connection={mode:"create",source:nodeId,fixed};
      elements["canvas-viewport"].classList.add("connecting"); return;
    }
    if(!event.target.closest(".node-header"))return;
    event.preventDefault();
    const selected=new Set(state.selectedNodeIds);
    if(!event.shiftKey && !selected.has(nodeId))selected.clear();
    selected.add(nodeId);
    const point=screenToWorld(event.clientX,event.clientY,state);
    const origins=[...selected].map((id)=>{const node=state.project.nodes.find((item)=>item.id===id);
      return{id,x:node.position.x,y:node.position.y};});
    frame.drag={start:point,origins,changed:false};
    store.updateEphemeral({selectedNodeIds:selected,selectedEdgeId:null});
  }
  function startEdgeHandlePointer(event) {
    const handle=event.target.closest(".edge-handle"); if(!handle || event.button!==0)return;
    const state=store.getState(),edge=state.project.edges.find((item)=>item.id===handle.dataset.edgeId);if(!edge)return;
    event.preventDefault();event.stopPropagation();
    const endpoint=handle.dataset.edgeEndpoint,fixedNodeId=endpoint==="source"?edge.target:edge.source;
    const portType=endpoint==="source"?"input":"output",node=state.project.nodes.find((item)=>item.id===fixedNodeId);
    const fixed=getPortCenter(fixedNodeId,portType,state,elements,geometry)||fallbackPortCenter(node,portType,state);
    frame.connection={mode:endpoint==="source"?"reconnect-source":"reconnect-target",edgeId:edge.id,endpoint,fixed};
    elements["canvas-viewport"].classList.add("connecting");
  }
  function handleNodeLayerClick(event) {
    const card=event.target.closest(".node-card");if(!card)return;
    const state=store.getState(),nodeId=card.dataset.nodeId,action=event.target.closest("[data-action]")?.dataset.action;
    if(action==="create-subflow"){try{store.transact("建立子流程",(draft)=>model.createSubflow(draft,nodeId));}catch(error){toast(error.message,"error");}return;}
    if(action==="open-subflow"){const node=state.project.nodes.find((item)=>item.id===nodeId);
      store.updateEphemeral({currentGraphId:node.subflowId,selectedNodeIds:new Set(),selectedEdgeId:null,viewport:{x:40,y:30,zoom:1}});return;}
    if(event.target.matches(".port.input") && frame.connection){beginEdgeCreation(frame.connection.source,nodeId);return;}
    if(!event.target.matches(".port")){const selected=event.shiftKey?new Set(state.selectedNodeIds):new Set();
      selected.add(nodeId);store.updateEphemeral({selectedNodeIds:selected,selectedEdgeId:null});}
  }
  function handleEdgeClick(event) {
    const path=event.target.closest("[data-edge-id]");if(!path)return;
    event.stopPropagation();store.updateEphemeral({selectedNodeIds:new Set(),selectedEdgeId:path.dataset.edgeId});
  }
  function startCanvasPointer(event) {
    if(event.target.closest(".node-card")||event.target.closest("[data-edge-id]"))return;
    elements["canvas-viewport"].focus();const start={x:event.clientX,y:event.clientY};
    const patch={selectedNodeIds:new Set(),selectedEdgeId:null};
    if(event.shiftKey){frame.selection={start,current:start};elements["selection-box"].hidden=false;}
    else{frame.pan={start,origin:{...store.getState().viewport}};elements["canvas-viewport"].classList.add("panning");}
    store.updateEphemeral(patch);
  }
  function handleGlobalPointerMove(event) {
    if(!frame.drag&&!frame.pan&&!frame.connection&&!frame.selection)return;
    const state=store.getState();
    if(frame.drag){const point=screenToWorld(event.clientX,event.clientY,state),dx=point.x-frame.drag.start.x,dy=point.y-frame.drag.start.y;
      for(const origin of frame.drag.origins){const card=findNodeCard(origin.id,elements);if(!card)continue;
        card.style.left=`${Math.round(origin.x+dx)}px`;card.style.top=`${Math.round(origin.y+dy)}px`;}
      redrawEdgesFromDom(state,elements,geometry);
      frame.drag={...frame.drag,changed:Math.abs(dx)>1||Math.abs(dy)>1,delta:{dx,dy}};return;}
    if(frame.pan){frame.viewport={...state.viewport,
      x:frame.pan.origin.x+event.clientX-frame.pan.start.x,y:frame.pan.origin.y+event.clientY-frame.pan.start.y};
      applyViewport({...state,viewport:frame.viewport},elements);return;}
    if(frame.connection){const pointer=screenToWorld(event.clientX,event.clientY,state);
      const edge=frame.connection.edgeId?state.project.edges.find((item)=>item.id===frame.connection.edgeId):null;
      const path=frame.connection.mode==="reconnect-source"?edgePath(pointer,frame.connection.fixed,edge?.type==="rework"):
        edgePath(frame.connection.fixed,pointer,edge?.type==="rework");
      elements["draft-edge"].setAttribute("d",path);elements["draft-edge"].hidden=false;return;}
    if(frame.selection){frame.selection={...frame.selection,current:{x:event.clientX,y:event.clientY}};
      drawSelectionBox(frame.selection);}
  }
  function handleGlobalPointerUp(event) {
    const state=store.getState();
    if(frame.drag){if(frame.drag.changed){const positions=frame.drag.origins.map((origin)=>{
      const card=findNodeCard(origin.id,elements);return[idOr(origin.id),{x:parseFloat(card.style.left),y:parseFloat(card.style.top)}];});
      store.transact("移動工序",(draft)=>{let next=draft;for(const[id,position]of positions)next=model.updateNode(next,id,{position});return next;});}
      frame.drag=null;}
    if(frame.pan){if(frame.viewport)store.updateEphemeral({viewport:frame.viewport});
      frame.pan=null;frame.viewport=null;elements["canvas-viewport"].classList.remove("panning");}
    if(frame.connection)completeConnection(event,frame.connection);
    if(frame.selection){completeSelection();frame.selection=null;elements["selection-box"].hidden=true;}
  }
  function completeConnection(event,connection=frame.connection) {
    const hit=documentRef?.elementFromPoint?.(event.clientX,event.clientY),card=hit?.closest(".node-card");
    const expected=connection.mode==="reconnect-source"?hit?.closest(".port.output"):hit?.closest(".port.input");
    cancelConnection();if(!card||!expected)return;
    const nodeId=card.dataset.nodeId;
    if(connection.mode==="create"){beginEdgeCreation(connection.source,nodeId);return;}
    try{reconnect(connection.edgeId,connection.endpoint,nodeId);}catch(error){toast(error.message,"error");}
  }
  function reconnect(edgeId,endpoint,nodeId) {
    store.transact("重新連線",(draft)=>model.reconnectEdge(draft,edgeId,endpoint,nodeId));
  }
  function cancelConnection() {
    frame.connection=null;elements["draft-edge"].hidden=true;
    elements["canvas-viewport"].classList.remove("connecting");
  }
  function beginEdgeCreation(source,target) {
    if(!source||!target||source===target)return;
    const type=store.getState().edgeType;store.updateEphemeral({pendingEdge:{source,target,type}});
    if(["condition","rework"].includes(type)){elements["edge-dialog-title"].textContent=type==="rework"?"受控返工設定":"條件分支設定";
      elements["edge-fields"].innerHTML=type==="rework"
        ? '<label>返工原因<input name="reason" required></label><label>觸發條件<input name="condition" required></label><label>最大返工次數<input name="maxAttempts" type="number" min="1" value="1" required></label>'
        : '<label>條件名稱<input name="label" required></label><label>條件公式<input name="condition"></label><label>預估通過比例（%）<input name="probability" type="number" min="0" max="100" value="50"></label><label><input name="isDefault" type="checkbox" style="width:auto"> 設為預設路徑</label>';
      elements["edge-form"].reset();elements["edge-dialog"].showModal();
    }else createPendingEdge({});
  }
  function finishEdgeDialog(event) {
    event.preventDefault();if(event.submitter?.value==="cancel"){store.updateEphemeral({pendingEdge:null});elements["edge-dialog"].close();return;}
    const data=Object.fromEntries(new FormData(event.currentTarget)),pending=store.getState().pendingEdge;
    createPendingEdge(pending.type==="rework"?{rework:{reason:data.reason,condition:data.condition,maxAttempts:Number(data.maxAttempts)}}:
      {label:data.label,condition:data.condition,probability:Number(data.probability),isDefault:Boolean(data.isDefault)});
    elements["edge-dialog"].close();
  }
  function createPendingEdge(extra) {
    const state=store.getState();try{store.transact("建立連線",(draft)=>model.addEdge(draft,state.currentGraphId,{...state.pendingEdge,...extra}));
      store.updateEphemeral({pendingEdge:null});}catch(error){toast(error.message,"error");}
  }
  function drawSelectionBox(selection=frame.selection) {
    const rect=elements["canvas-viewport"].getBoundingClientRect(),a=selection.start,b=selection.current;
    Object.assign(elements["selection-box"].style,{left:`${Math.min(a.x,b.x)-rect.left}px`,top:`${Math.min(a.y,b.y)-rect.top}px`,
      width:`${Math.abs(b.x-a.x)}px`,height:`${Math.abs(b.y-a.y)}px`});
  }
  function completeSelection() {
    const selected=new Set(),selectionRect=elements["selection-box"].getBoundingClientRect(),viewportRect=elements["canvas-viewport"].getBoundingClientRect();
    for(const card of elements["node-layer"].children){const rect=card.getBoundingClientRect();
      if(rect.right>=selectionRect.left&&rect.left<=selectionRect.right&&rect.bottom>=selectionRect.top&&rect.top<=selectionRect.bottom&&rect.right>=viewportRect.left)selected.add(card.dataset.nodeId);}
    store.updateEphemeral({selectedNodeIds:selected,selectedEdgeId:null});
  }
  function zoom(event) {
    event.preventDefault();const state=store.getState(),rect=elements["canvas-viewport"].getBoundingClientRect();
    const x=event.clientX-rect.left,y=event.clientY-rect.top,bx=(x-state.viewport.x)/state.viewport.zoom,by=(y-state.viewport.y)/state.viewport.zoom;
    const z=clamp(state.viewport.zoom*(event.deltaY>0?.9:1.1),.35,1.8);
    store.updateEphemeral({viewport:{x:x-bx*z,y:y-by*z,zoom:z}});
    applyViewport(store.getState(),elements);
  }
  function deleteSelection() {
    const state=store.getState();if(!state.selectedNodeIds.size&&!state.selectedEdgeId)return;
    const withSubflow=[...state.selectedNodeIds].some((id)=>state.project.nodes.find((node)=>node.id===id)?.subflowId);
    if(withSubflow&&!windowRef?.confirm?.("選取的工序包含子流程。確定連同子流程一起刪除？"))return;
    store.transact("刪除選取",(draft)=>{let next=draft;if(state.selectedNodeIds.size)next=model.removeNodes(next,[...state.selectedNodeIds]);
      if(state.selectedEdgeId)next=model.removeEdges(next,[state.selectedEdgeId]);return next;});
    store.updateEphemeral({selectedNodeIds:new Set(),selectedEdgeId:null});
  }
  function duplicateSelection() {
    const state=store.getState(),clipboard=[...state.selectedNodeIds].map((id)=>state.project.nodes.find((node)=>node.id===id)).filter(Boolean).map(structuredClone);
    store.updateEphemeral({clipboard});duplicateClipboard(clipboard);
  }
  function duplicateClipboard(clipboard=store.getState().clipboard) {
    if(!clipboard.length)return;const state=store.getState(),ids=[];
    store.transact("複製工序",(draft)=>{let next=draft;for(const original of clipboard){const copy=structuredClone(original);
      delete copy.id;copy.name=`${original.name} 複本`;copy.subflowId=null;copy.position={x:original.position.x+35,y:original.position.y+35};
      next=model.addNode(next,state.currentGraphId,copy);ids.push(next.nodes.at(-1).id);}return next;});
    store.updateEphemeral({selectedNodeIds:new Set(ids)});
  }
  function handleKeyboard(event) {
    if(elements["editor-view"]?.hidden)return;const state=store.getState(),key=event.key.toLowerCase();
    if(event.key==="Escape"&&frame.connection){event.preventDefault();cancelConnection();return;}
    if(event.target?.matches?.("input,textarea,select"))return;
    if((event.ctrlKey||event.metaKey)&&key==="z"){event.preventDefault();event.shiftKey?store.redo():store.undo();}
    else if((event.ctrlKey||event.metaKey)&&key==="y"){event.preventDefault();store.redo();}
    else if((event.ctrlKey||event.metaKey)&&key==="c"){store.updateEphemeral({clipboard:[...state.selectedNodeIds].map((id)=>state.project.nodes.find((node)=>node.id===id)).filter(Boolean).map(structuredClone)});}
    else if((event.ctrlKey||event.metaKey)&&key==="v")duplicateClipboard();
    else if((event.ctrlKey||event.metaKey)&&key==="d"){event.preventDefault();duplicateSelection();}
    else if(event.key==="Delete"||event.key==="Backspace"){event.preventDefault();deleteSelection();}
  }
  function bind() {
    on(elements["node-layer"],"pointerdown",startNodePointer);on(elements["node-layer"],"click",handleNodeLayerClick);
    on(elements["edge-paths"],"click",handleEdgeClick);on(elements["edge-overlay-layer"],"pointerdown",startEdgeHandlePointer);
    on(elements["canvas-viewport"],"pointerdown",startCanvasPointer);on(elements["canvas-viewport"],"wheel",zoom,{passive:false});
    on(elements["edge-form"],"submit",finishEdgeDialog);on(documentRef,"pointermove",handleGlobalPointerMove);
    on(documentRef,"pointerup",handleGlobalPointerUp);on(windowRef,"keydown",handleKeyboard);
    on(elements["undo-button"],"click",()=>store.undo());on(elements["redo-button"],"click",()=>store.redo());
  }
  return {bind,destroy:()=>controller.abort(),reconnect,startNodePointer,startEdgeHandlePointer,startCanvasPointer,
    handleGlobalPointerMove,handleGlobalPointerUp,completeConnection,cancelConnection,beginEdgeCreation,
    finishEdgeDialog,createPendingEdge,drawSelectionBox,completeSelection,duplicateSelection,
    duplicateClipboard,deleteSelection,handleKeyboard};
}
function idOr(value){return value;}
