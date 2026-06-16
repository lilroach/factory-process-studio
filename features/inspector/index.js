import { selectedEdge, selectedNode } from "../../editor/selectors.js";
import { edgeInspectorTemplate, nodeInspectorTemplate } from "./templates.js";

export function createInspectorFeature({
  store, elements = {}, model = {}, domain = {}, repository = {}, toast = () => {},
  schedule = setTimeout, cancel = clearTimeout, window: host = globalThis,
  document: documentRef = globalThis.document
} = {}) {
  if (typeof domain.projectNodeFields !== "function") {
    throw new TypeError("projectNodeFields must be a function");
  }
  if (typeof domain.evaluateFields !== "function") {
    throw new TypeError("evaluateFields must be a function");
  }
  const controller = new AbortController();
  let timer = null;
  let lastRenderKey = null;
  function render(state = store?.getState?.()) {
    if (!state || !elements["inspector-content"]) return;
    const nextKey = inspectorRenderKey(state);
    if (!shouldRenderInspector(lastRenderKey, nextKey, activeFieldDescriptor(documentRef))) {
      lastRenderKey = nextKey;
      return;
    }
    lastRenderKey = nextKey;
    const node = selectedNodeStrict(state), edge = selectedEdgeStrict(state);
    elements["inspector-empty"].hidden = Boolean(node || edge);
    elements["inspector-content"].hidden = !node && !edge;
    elements["inspector-content"].innerHTML = node
      ? nodeInspectorTemplate(node,state.project,domain) : edge ? edgeInspectorTemplate(edge) : "";
  }
  function parseInput(input, definition) {
    if (input.type === "checkbox") return input.checked;
    if (input.multiple) return [...input.selectedOptions].map((option) => option.value);
    if (definition?.type === "number") return input.value === "" ? null : input.value;
    if (input.type === "number") return Number(input.value || 0);
    return input.value;
  }
  function debounceNode(nodeId, changes) {
    cancel(timer);
    timer = schedule(() => store.transact("編輯工序", (draft) => model.updateNode(draft,nodeId,changes)),180);
  }
  function debounceEdge(edgeId, changes) {
    cancel(timer);
    timer = schedule(() => store.transact("編輯連線", (draft) => model.updateEdge(draft,edgeId,changes)),180);
  }
  async function handleInspectorInput(event) {
    const input = event.target, state = store.getState();
    const node = selectedNodeStrict(state), edge = selectedEdgeStrict(state);
    if (!node && !edge) return;
    if (input.dataset.propertyId && node) {
      const definition = state.project.propertyDefinitions.find((item) => item.id === input.dataset.propertyId && !item.system);
      if (!definition) return;
      if (definition.type === "attachment" && input.type === "file") {
        await addAttachments(node, definition, input.files || []);
        input.value = "";
        return;
      }
      let normalized;
      try { normalized = domain.normalizePropertyValue(definition,parseInput(input,definition)); }
      catch (error) { toast(`欄位值無效：${error.message}`,"error"); return; }
      debounceNode(node.id,{propertyValues:{...node.propertyValues,[definition.id]:normalized}});
      return;
    }
    if (input.dataset.materialKey && node) {
      const materials = structuredClone(node.materials);
      materials[Number(input.dataset.materialIndex)][input.dataset.materialKey] = parseInput(input);
      debounceNode(node.id,{materials}); return;
    }
    if (input.dataset.qualityKey && node) {
      const qualityControls = structuredClone(node.qualityControls || []);
      qualityControls[Number(input.dataset.qualityIndex)][input.dataset.qualityKey] = parseInput(input);
      debounceNode(node.id,{qualityControls}); return;
    }
    if (!input.name) return;
    if (input.name.startsWith("edge.") && edge) debounceEdge(edge.id,nestedChange(edge,input.name.slice(5),parseInput(input)));
    else if (node) debounceNode(node.id,nestedChange(node,input.name,parseInput(input)));
  }
  function handleInspectorAction(event) {
    const button = event.target.closest("[data-inspector-action]");
    if (!button) return;
    const state = store.getState(), node = selectedNodeStrict(state), edge = selectedEdgeStrict(state);
    const action = button.dataset.inspectorAction;
    if (action === "delete-node" && node) {
      if (node.subflowId && !host.confirm?.("刪除此節點也會刪除其子流程，確定繼續？")) return;
      store.transact("刪除工序",(draft)=>model.removeNodes(draft,[node.id]));
      store.updateEphemeral({selectedNodeIds:new Set()}); return;
    }
    if (action === "delete-edge" && edge) {
      store.transact("刪除連線",(draft)=>model.removeEdges(draft,[edge.id]));
      store.updateEphemeral({selectedEdgeId:null}); return;
    }
    if (action === "duplicate-node" && node) {
      let duplicateId = null;
      store.transact("複製工序",(draft)=>{
        const next=model.addNode(draft,state.currentGraphId,{
          ...structuredClone(node),id:undefined,name:`${node.name} 複本`,subflowId:null,
          position:{x:node.position.x+35,y:node.position.y+35}
        });
        duplicateId=next.nodes.at(-1).id;
        return next;
      });
      if (duplicateId) store.updateEphemeral({
        selectedNodeIds:new Set([duplicateId]),selectedEdgeId:null
      });
      return;
    }
    if (action === "add-material" && node) updateNodeList("新增物料",node,"materials",[
      ...node.materials,{name:"",partNo:"",type:"material",usage:0,unit:"件",lossRate:0,stock:0,safetyStock:0,supplier:""}
    ]);
    if (action === "remove-material" && node) updateNodeList("移除物料",node,"materials",
      node.materials.filter((_,index)=>index!==Number(button.dataset.index)));
    if (action === "add-quality-control" && node) updateNodeList("新增品質管制",node,"qualityControls",[
      ...(node.qualityControls||[]),{id:crypto.randomUUID(),item:"",method:"",standard:"",sampleFrequency:"",sampleSize:0,defectRate:0,owner:"",action:""}
    ]);
    if (action === "remove-quality-control" && node) updateNodeList("移除品質管制",node,"qualityControls",
      (node.qualityControls||[]).filter((_,index)=>index!==Number(button.dataset.index)));
    if (button.dataset.attachmentAction && node) {
      handleAttachmentAction(button,node);
      return;
    }
    if (action === "add-custom-field") addCustomField(state);
  }
  function updateNodeList(label,node,key,value) {
    store.transact(label,(draft)=>model.updateNode(draft,node.id,{[key]:value}));
  }
  async function addAttachments(node, definition, files) {
    const current = Array.isArray(node.propertyValues?.[definition.id]) ? node.propertyValues[definition.id] : [];
    const nextIds = [...current];
    try {
      for (const file of files) {
        const id = crypto.randomUUID();
        await repository.saveAttachment({
          id,
          projectId: store.getState().project.project.id,
          name: file.name || "attachment",
          type: file.type || "application/octet-stream",
          size: file.size,
          blob: file,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        nextIds.push(id);
      }
      store.transact("新增附件",(draft)=>model.updateNode(draft,node.id,{
        propertyValues:{...node.propertyValues,[definition.id]:nextIds}
      }));
    } catch (error) {
      toast(`附件儲存失敗：${error.message}`,"error");
    }
  }
  async function handleAttachmentAction(button,node) {
    const action = button.dataset.attachmentAction;
    const attachmentId = button.dataset.attachmentId;
    const propertyId = button.dataset.propertyId;
    if (!attachmentId || !propertyId) return;
    try {
      if (action === "remove") {
        const values = Array.isArray(node.propertyValues?.[propertyId]) ? node.propertyValues[propertyId] : [];
        store.transact("移除附件",(draft)=>model.updateNode(draft,node.id,{
          propertyValues:{...node.propertyValues,[propertyId]:values.filter((id)=>id!==attachmentId)}
        }));
        await repository.deleteUnreferencedAttachments?.(store.getState().project);
        return;
      }
      const attachment = await repository.getAttachment?.(attachmentId);
      if (!attachment?.blob) throw new Error("找不到附件內容");
      const url = URL.createObjectURL(attachment.blob);
      if (action === "open") host.open?.(url,"_blank","noopener");
      if (action === "download") {
        const link = documentRef.createElement("a");
        link.href = url;
        link.download = attachment.name || "attachment";
        link.click();
      }
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch (error) {
      toast(`附件操作失敗：${error.message}`,"error");
    }
  }
  function addCustomField(state) {
    const label = host.prompt?.("欄位名稱","自訂指標"); if (!label?.trim()) return;
    const definitions = state.project.propertyDefinitions.filter((item)=>!item.system);
    const key = host.prompt?.("欄位代碼（英文、數字、底線）",`field_${definitions.length+1}`)?.trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return toast("欄位代碼格式無效","error");
    if (definitions.some((item)=>item.key===key)) return toast("欄位代碼已存在","error");
    const inputType = host.prompt?.("型別：text / number / percentage / boolean / date / select / unit / formula","number");
    const type = inputType==="boolean"?"checkbox":["percentage","unit"].includes(inputType)?"number":inputType || "text";
    const formula = type==="formula" ? host.prompt?.("公式，可引用本卡片欄位及 @專案參數","cycleTime * @demand") || "" : "";
    const visibleWhen = host.prompt?.("顯示條件（可留空）","") || "";
    store.transact("新增自訂欄位",(draft)=>{
      const id=crypto.randomUUID();
      const next=domain.addPropertyDefinition(draft,{id,key,name:label.trim(),type,formula,config:inputType==="percentage"?{unit:"percent"}:{}});
      const definition=next.propertyDefinitions.find((item)=>item.id===id); definition.visibleWhen=visibleWhen;
      next.displayPreferences.fields.push(`custom:${key}`); return next;
    });
  }
  function bind() {
    for (const type of ["input","change"]) elements["inspector-content"]?.addEventListener(type,handleInspectorInput,{signal:controller.signal});
    elements["inspector-content"]?.addEventListener("click",handleInspectorAction,{signal:controller.signal});
  }
  return {bind,render,destroy(){controller.abort();cancel(timer);}};
}

export function inspectorRenderKey(state) {
  const node = selectedNodeStrict(state), edge = selectedEdgeStrict(state);
  const definitions = JSON.stringify(state.project?.propertyDefinitions || []);
  if (node) return {
    target: `node:${node.id}`,
    definitions,
    key: `node:${node.id}:${definitions}:${JSON.stringify(node)}`
  };
  if (edge) return {
    target: `edge:${edge.id}`,
    definitions,
    key: `edge:${edge.id}:${definitions}:${JSON.stringify(edge)}`
  };
  return { target: "empty", definitions, key: `empty:${definitions}` };
}

export function shouldRenderInspector(previous, next, activeDescriptor) {
  if (!previous) return true;
  if (previous.key === next.key) return false;
  return !(activeDescriptor && previous.target === next.target &&
    previous.definitions === next.definitions);
}

function selectedNodeStrict(state) {
  if (state.selectedNodeIds?.size !== 1) return null;
  return selectedNode(state);
}

function selectedEdgeStrict(state) {
  if (state.selectedNodeIds?.size) return null;
  return selectedEdge(state);
}

function activeFieldDescriptor(documentRef) {
  const element = documentRef?.activeElement;
  if (!element?.closest?.("#inspector-content")) return null;
  return {
    name: element.name || "",
    propertyId: element.dataset?.propertyId || "",
    materialKey: element.dataset?.materialKey || "",
    qualityKey: element.dataset?.qualityKey || ""
  };
}

function nestedChange(object,path,value) {
  const parts=path.split("."); if(parts.length===1)return{[parts[0]]:value};
  const [root,...rest]=parts,next=structuredClone(object[root]||{}); let cursor=next;
  while(rest.length>1){const key=rest.shift();cursor[key]=structuredClone(cursor[key]||{});cursor=cursor[key];}
  cursor[rest[0]]=value; return {[root]:next};
}
