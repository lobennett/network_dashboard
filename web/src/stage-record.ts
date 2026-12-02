import {surfaceQCPanel} from './surface-qc';
import { element, details, type RecordRow } from './review';
import { stages, reviewMetrics, humanize, type Stage, type Subject } from './pipeline';
import { acquisitionRecords } from './flywheel';
import { scanPrefix } from './scans';
export type StageFile = {id:string;path:string;dataset_id:string;content_id:string;stage_basis?:string};
export type Derivative = {source_project:string;active:boolean;reconstruction_verified?:boolean|null};
export type StageRecord = {stage:string;subject:string;derivatives?:Derivative[];derivative?:Derivative|null;in_derivative?:boolean;processing:RecordRow[];inputs:StageFile[];outputs:StageFile[];findings:RecordRow[];decisions:RecordRow[];milestones:RecordRow[];snapshot_kind:string;note:string;reference?:{label:string;study_commit:string;source_study?:string};supporting_files?:(StageFile & {purpose:string})[]};
export const stageMethods: Record<Stage,{tools:string;inputs:string;outputs:string;change:string}> = {
 source:{tools:'network_fw2bids · Flywheel API',inputs:'Flywheel acquisitions: DICOM archives and GE P-files.',outputs:'Selection records with acquisition IDs and reasons.',change:'Select supported acquisitions; skip qa-reject scans and unsupported acquisition types before download.'},
 bids:{tools:'network_fw2bids · dcm2niix · CNI spiral-recon · PyDeface',inputs:'Selected DICOMs; existing CNI fieldmap/magnitude reconstructions.',outputs:'BIDS NIfTI/JSON files and conversion/defacing receipts.',change:'Convert DICOMs, import CNI fieldmap/magnitude pairs, and deface anatomy before storage.'},
 trim:{tools:'network_fmri · global_signal_plots · NiBabel',inputs:'Converted functional images.',outputs:'Trimmed BOLD plus gs-pretrim and gs-posttrim derivatives.',change:'Remove the first 7 volumes from each functional scan. This changes time-series length; it does not exclude the scan.'},
 events:{tools:'network_events · network_fmri',inputs:'Canonical behavioral files, participant metadata and trimmed BOLD.',outputs:'Events and participants.',change:'Generate events against upstream-trimmed BOLD. Behavioral timing findings inform later analysis decisions.'},
 b0:{tools:'network_fmri · BIDS Validator',inputs:'Session fieldmap/magnitude and BOLD sidecar JSONs.',outputs:'Linked sidecars and BIDS validation logs.',change:'Set matching B0FieldIdentifier on fieldmaps and B0FieldSource on BOLD within each session. Run after gs-posttrim and before MRIQC or FreeSurfer; this changes metadata, not image volumes.'},
 mriqc:{tools:'MRIQC 24.0.2 · network_fmri',inputs:'Prepared BIDS images.',outputs:'Image-quality metrics (IQMs), HTML reports and extraction receipts.',change:'Measure image quality. MRIQC does not exclude scans; its metrics inform the scan-review stage.'},
 review:{tools:'network_qa · network_fmri · manual review',inputs:'MRIQC metrics, echo completeness, scan lengths and behavioral findings.',outputs:'scan_decisions.tsv, approval records and curated BIDS.',change:'Record preprocessing retention separately from task-model exclusions. High motion is a review flag, not an automatic exclusion.'},
 surfaces:{tools:'FreeSurfer 8.2.0 · FSQC 2.1.4 · network_fmri · manual review',inputs:'Selected, defaced anatomical scans.',outputs:'Reconstruction, FSQC metrics and overlays, and surface_review.tsv.',change:'Reconstruct surfaces in parallel with MRIQC. Inspect and approve the reconstruction before fMRIPrep.'},
 fmriprep:{tools:'fMRIPrep · BABS / MechaBABS · network_fmri',inputs:'Retained BIDS scans and the approved FreeSurfer 8.2 reconstruction.',outputs:'Preprocessed BOLD, surfaces, confounds, transforms and reports.',change:'Preprocess retained scans using approved surfaces. Do not trim canonical data again.'},
 registration:{tools:'fmriprepviz 0.1.0 · network_fmri · manual review',inputs:'T1w-space BOLD references and the approved FreeSurfer ribbon.',outputs:'Registration flipbook, input checksums and final approval.',change:'Overlay the ribbon on BOLD references to inspect alignment across runs. Final approval does not override analysis exclusions.'},
 current:{tools:'All recorded stages',inputs:'Current study inventory.',outputs:'Currently registered files, metrics and decisions.',change:'Latest files, metrics and decisions across all stages; this is not a historical stage snapshot.'},
};
export function stageMetrics(data:Subject,scan:RecordRow,stage:Stage):RecordRow {
 if(stage==='review'||stage==='current') return reviewMetrics(data,scan);
 if(stage!=='mriqc') return {};
 const echo=data.entities.find(e=>e.echo==='2' && e.suffix===scan.suffix && scanPrefix(e)===scanPrefix(scan));
 const finding=data.findings.find(f=>f.finding_type==='mriqc' && f.entity_key===(echo?.entity_key??scan.entity_key));
 try {return finding ? JSON.parse(String(finding.evidence_json)):{};} catch{return {};}
}
export function evidenceExplanation(type:string):string {
 return ({
  'flywheel-acquisition':'Acquisition metadata and selection reasons queried from Flywheel. A current inventory audit is not evidence of an earlier conversion selection.',
  'mriqc':'Image-quality metrics computed by MRIQC from an input image. Functional motion review uses echo-2; FD percentages must have a recorded 0.5 mm threshold.',
  'scan-review':'Review rows assembled by network_qa from MRIQC, echo completeness, TR counts and behavioral evidence. Flags are review prompts, not automatic exclusions. Decisions record reviewer and scope.',
  'behavior-truncation':'network_events timing reconciliation records where behavioral rows were truncated or could not align with the scan. A timing finding does not itself drop BOLD.',
  'fmriprep-output-check':'network_fmri checks extracted fMRIPrep outputs and image headers against the retained scan inventory. This is a completeness check, not a visual approval.',
  'registration-output':'fmriprepviz overlays the approved FreeSurfer ribbon on each T1w-space BOLD reference. Recorded checksums identify its inputs.',
  'final-output-review':'A manual decision bound to the recorded fMRIPrep, review and registration output commits. It remains distinct from task-model eligibility.',
 } as Record<string,string>)[type]??'A recorded pipeline result. Expand the original fields to inspect its source and parameters; absent methodology remains unrecorded.';
}
export function evidenceCard(row:RecordRow):HTMLElement {
 const card=element('details','','evidence-card');
 let value:RecordRow={};try{value=JSON.parse(String(row.evidence_json));}catch{}
 const explanation=row.finding_type==='registration-output'&&value.reconstruction_verified===false?'fmriprepviz overlays a ribbon whose reconstruction is not verified against this fMRIPrep derivative. It may not match the source T1w space.':evidenceExplanation(String(row.finding_type));
 card.append(element('summary',humanize(row.finding_type)),element('p',explanation));
 if(row.evidence_path)card.append(element('p',`Source record: ${row.evidence_path}`,'file-path'));
 const raw=element('details');raw.append(element('summary','Recorded fields'),details(Object.keys(value).length?value:row));card.append(raw);return card;
}
function softwareText(software:unknown):string {
 if(!software||typeof software!=='object')return 'Executed software version unrecorded';
 return Object.entries(software).map(([key,value])=>`${humanize(key)}: ${typeof value==='object'?JSON.stringify(value):value??'unrecorded'}`).join(' · ');
}
export function stageReport(data:Subject,stage:Stage,record:StageRecord|undefined,open:(file:StageFile,trace?:boolean)=>void,chooseDerivative?:(path:string)=>void):HTMLElement {
 const panel=element('section','','stage-report'), method=stageMethods[stage];
 if(stage==='current'){panel.hidden=true;return panel;}
 // Heading plus one sentence; the full method description stays in the collapsed details.
 const overview=element('div','','stage-overview'),sentence=method.change.match(/^.+?\.(?=\s|$)/)?.[0]??method.change;
 overview.append(element('h2',stages.find(s=>s.id===stage)?.title??stage),element('p',sentence));
 const io=element('dl','','stage-io');
 for(const [key,value] of [...(sentence!==method.change?[['What changes',method.change]]:[]),['Inputs',method.inputs],['Outputs',method.outputs],['Configured tools',method.tools]])io.append(element('dt',key),element('dd',value));
 const supporting=element('details','','stage-supporting');supporting.append(element('summary','Method, versions and provenance'),io);panel.append(overview);
 if(record){const download=element('button','Download stage record (JSON)','text-button');download.onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));const link=element('a');link.href=url;link.download=`sub-${record.subject}_${stage}_record.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};supporting.append(download);}
 if(!record){panel.append(element('p','Loading recorded stage evidence…','muted'));return panel;}
 if(record.derivatives?.length){
  const label=element('label','fMRIPrep derivative ','derivative-picker'),select=element('select');select.setAttribute('aria-label','fMRIPrep derivative');
  if(!record.derivative){const option=element('option','Active campaign');option.value='';select.append(option);}
  for(const entry of record.derivatives){const option=element('option',`${entry.source_project.split('/').pop()}${entry.active?' (active campaign)':''}`);option.value=entry.source_project;select.append(option);}
  select.value=record.derivative?.source_project??'';select.onchange=()=>chooseDerivative?.(select.value);label.append(select);panel.append(label);
 }
 if(record.in_derivative===false){panel.append(element('p',`sub-${record.subject} is not in this derivative.`,'stage-state'));return panel;}
 if(stage==='registration'&&record.derivative?.reconstruction_verified===false){const warning=element('p','Reconstruction not verified: this ribbon is not proven to be the reconstruction fMRIPrep used and may not match its T1w space.','gap');warning.setAttribute('role','alert');panel.append(warning);}
 if(record.reference){const reference=element('aside','','stage-reference');reference.append(element('strong',record.reference.label),element('p','These completed outputs come from the pilot study. The full-sample campaign status and review decisions remain separate.'),element('small',`Source study commit: ${record.reference.study_commit}`));panel.append(reference);}
 const notStarted=!record.derivative&&!record.reference&&!record.outputs.length&&['fmriprep','registration'].includes(stage)&&!data.attempts.some(a=>a.stage==='fmriprep'&&['complete','success'].includes(String(a.state)));
 if(notStarted)panel.append(element('p',stage==='registration'?'Waiting for fMRIPrep — registration reports will appear after preprocessing completes.':'Not started — this campaign has no fMRIPrep results yet.','stage-state'));
 const pending=record.findings.filter(f=>{try{const r=JSON.parse(String(f.evidence_json));return r.approval_required==='yes'&&r.approved!=='yes';}catch{return false;}}).length;
 const quick=element('div','','stage-check-summary');quick.append(element('span',`${record.inputs.length} linked input versions`),element('span',`${record.outputs.length} output versions`),element('span',['review','surfaces','registration'].includes(stage)?pending?`${pending} needs approval`:record.findings.length||record.decisions.length?'See recorded review decisions':'Approval unrecorded':`${record.findings.length} findings`));panel.append(quick);
 const receipts=element('div','','stage-receipts');for(const file of record.supporting_files??[]){const button=element('button',file.purpose,'text-button');button.title=`${file.path} · Current supporting record`;button.onclick=()=>open(file);receipts.append(button);}if(receipts.children.length){receipts.prepend(element('span','Receipts & reports: ','muted'));panel.append(receipts);}
 const versions=element('details','','software-records');versions.append(element('summary','Executed software and parameters'));
 for(const p of record.processing){const text=softwareText(p.software);const item=element('details');item.append(element('summary',`${humanize(p.stage)} · ${p.scope??"Scope unrecorded"} — ${text}`),details(p));versions.append(item);}
 if(!record.processing.length)versions.append(element('p','Execution versions unrecorded. Configured tools above describe the workflow, not proof of an execution.','muted'));
 supporting.append(versions);
 const changes=element('section','','stage-changes');changes.append(element('h3','Review and exclusions'));
 if(stage==='source'){
  if(!acquisitionRecords(data).length)changes.append(element('p','Source selection unrecorded; upstream exclusions are unknown.','gap'));
 }else if(stage==='review'){
  const flagged=record.findings.filter(f=>{try{return Boolean(JSON.parse(String(f.evidence_json)).flags);}catch{return false;}});
  const exclusions=record.decisions.filter(d=>['drop','exclude'].includes(String(d.decision)));
  changes.append(element('p',`${flagged.length} flagged review rows. ${exclusions.length} recorded exclusion${exclusions.length===1?'':'s'}.`));
  for(const d of exclusions){const e=data.entities.find(e=>e.entity_key===d.entity_key);const block=element('div','','exclusion-row');block.append(element('strong',e?`${scanPrefix(e)} ${e.suffix}`:String(d.entity_key)),element('p',`${d.scope==='task_first_level'?'Task models only — BOLD retained unless separately dropped':d.scope==='preprocessing'?'Excluded from preprocessing':humanize(d.scope)}: ${d.reason??'Reason unrecorded'}${d.reviewer?` · ${d.reviewer}`:''}`));changes.append(block);}
  if(!record.findings.length&&!record.decisions.length)changes.append(element('p','Review decisions unrecorded; no retention or exclusion can be inferred.','gap'));
 }else if(stage==='mriqc')changes.append(element('p','MRIQC produces metrics and reports. Scan exclusions belong to Scan review.'));
 else if(stage==='events')changes.append(element('p',`${record.findings.length} behavioral timing findings recorded. Task-model decisions belong to Scan review.`));
 else if(stage==='trim')changes.append(element('p','Volumes are removed, not whole scans. Actual removal counts require a recorded trimming receipt.'));
 else if(!notStarted&&!record.outputs.length&&!(record.supporting_files??[]).length)changes.append(element('p','Historical files unrecorded for this stage; later files are not substituted.','gap'));
 if(changes.children.length>1)panel.append(changes);
 if(stage==='surfaces')panel.append(surfaceQCPanel(record,file=>open(file)));
 if(stage==='surfaces'||stage==='registration'&&!notStarted){
  const approvals=element('section','','stage-approvals');approvals.append(element('h3',stage==='registration'?'Final output decisions':'Surface decisions'));
  if(!record.decisions.length)approvals.append(element('p','Approval unrecorded.','muted'));
  for(const d of record.decisions)approvals.append(element('p',`${humanize(d.decision)}${d.reviewer?` · ${d.reviewer}`:''}${d.reviewed_at?` · ${d.reviewed_at}`:''} — ${d.reason??'Reason unrecorded'}`));
  panel.append(approvals);
 }
 if(stage!=='source'){
  const files=element('details','','stage-output-files');files.append(element('summary',`Stage outputs (${record.outputs.length} recorded file versions)`));
  if(!record.outputs.length)files.append(element('p',notStarted?'No outputs yet.':'Historical file inventory unrecorded. Later files are not substituted here.','gap'));
  else {files.append(element('p','Exact transformation outputs and current stage derivatives are labeled separately. Older versions may be unavailable.','muted'));
   for(const file of record.outputs.slice(0,100)){const row=element('div','','stage-file-row'),button=element('button',file.path.split('/').pop(),'text-button');button.title=file.path;button.onclick=()=>open(file);row.append(button,element('small',file.stage_basis==='recorded_transformation'?'Exact transformation output':'Current stage derivative'));files.append(row);}
   if(record.outputs.length>100)files.append(element('p',`Showing the first 100 of ${record.outputs.length} files. Select a scan below to narrow the list.`,'muted'));
  }
  supporting.append(files);
  const inputs=element('details','','stage-input-files');inputs.append(element('summary',`Recorded inputs (${record.inputs.length} file versions)`));
  if(!record.inputs.length)inputs.append(element('p','Exact input file links unrecorded. The workflow inputs describe the expected data.','muted'));
  for(const file of record.inputs.slice(0,100)){const button=element('button',file.path.split('/').pop(),'text-button');button.title=`${file.path} — trace input history; original source images are not previewed here`;button.onclick=()=>open(file,true);inputs.append(button);}
  if(record.inputs.length>100)inputs.append(element('p','Showing the first 100 inputs. Download the stage record for the complete list.','muted'));
  supporting.append(inputs);
 }
 const evidence=element('details','','stage-evidence');evidence.append(element('summary',`Evidence and processing records (${record.findings.length} findings / ${record.milestones.length} milestones)`));
 for(const f of record.findings.filter(f=>f.finding_type!=='flywheel-acquisition').slice(0,100))evidence.append(evidenceCard(f));
 for(const row of record.milestones){const card=element('details');card.append(element('summary',`${humanize(row.stage)}: ${humanize(row.state)}`),details(row));evidence.append(card);}
 supporting.append(evidence);panel.append(supporting);return panel;
}

export function stageSubject(data:Subject,stage:Stage,record?:StageRecord):Subject {
 if(stage==='current')return data;
 const findings=record?.findings??[],decisions=record?.decisions??[],outputs=record?.outputs??[];
 const keys=new Set([...findings,...decisions].map(r=>r.entity_key));
 const mentioned=data.entities.filter(e=>keys.has(e.entity_key));
 const entities=data.entities.filter(e=>{
  if(e.namespace!=='raw'||e.echo)return true;
  const prefix=scanPrefix(e)+'_';
  return keys.has(e.entity_key)||mentioned.some(m=>scanPrefix(m)===scanPrefix(e)&&m.suffix===e.suffix)||outputs.some(f=>{
   const basename=f.path.split('/').pop()??'';
   return basename.startsWith(prefix)&&new RegExp('_'+String(e.suffix)+'[.]').test(basename);
  });
 });
 return {...data,entities,findings,decisions};
}
