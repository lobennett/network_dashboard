// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { stageMetrics, evidenceExplanation, stageReport } from './stage-record';
import type { Subject } from './pipeline';
const scan={entity_key:'scan',subject:'s03',suffix:'bold'};
const data:Subject={entities:[scan],attempts:[],decisions:[],findings:[{entity_key:'scan',finding_type:'scan-review',evidence_json:'{"fd_mean":0.3,"tr_count":100,"flags":"high_motion"}'}]};
const emptyStageRecord={subject:'s03',processing:[],inputs:[],outputs:[],findings:[],decisions:[],milestones:[],snapshot_kind:'recorded_stage_evidence',note:''};
it('identifies an unstarted fMRIPrep campaign instead of implying lost historical files',()=>{
 const subject={...data,attempts:[{stage:'fmriprep',scope:'dataset',attempt:1,state:'ready'}]};
 const panel=stageReport(subject,'fmriprep',{...emptyStageRecord,stage:'fmriprep'},vi.fn());
 expect(panel.querySelector('.stage-state')?.textContent).toContain('Not started');
 expect(panel.textContent).not.toContain('Historical file');
});
it('explains registration waiting on fMRIPrep without requesting premature final approval',()=>{
 const subject={...data,attempts:[{stage:'fmriprep',scope:'dataset',attempt:1,state:'ready'}]};
 const panel=stageReport(subject,'registration',{...emptyStageRecord,stage:'registration'},vi.fn());
 expect(panel.querySelector('.stage-state')?.textContent).toContain('Waiting for fMRIPrep');
 expect(panel.textContent).not.toContain('Historical file');
 expect(panel.querySelector('.stage-approvals')).toBeNull();
});
it('retains the provenance gap when processing completed but its files are unrecorded',()=>{
 const subject={...data,attempts:[{stage:'fmriprep',scope:'dataset',attempt:1,state:'complete'}]};
 const panel=stageReport(subject,'fmriprep',{...emptyStageRecord,stage:'fmriprep'},vi.fn());
 expect(panel.querySelector('.stage-state')).toBeNull();
 expect(panel.textContent).toContain('Historical file inventory unrecorded');
});
it('keeps later MRIQC and approval metrics out of conversion and trimming',()=>{
 expect(stageMetrics(data,scan,'bids')).toEqual({});
 expect(stageMetrics(data,scan,'trim')).toEqual({});
 expect(stageMetrics(data,scan,'review').fd_mean).toBe(0.3);
});
it('explains evidence without calling a review flag an exclusion',()=>{
 expect(evidenceExplanation('mriqc')).toContain('MRIQC');
 expect(evidenceExplanation('scan-review')).toContain('not automatic exclusions');
});
it('separates known transformations and unknown history with recorded software',()=>{
 const record={stage:'bids',subject:'s03',processing:[{id:'a',stage:'defacing',software:{name:'PyDeface',version:'2.1.0'}}],inputs:[],outputs:[],findings:[],decisions:[],milestones:[],snapshot_kind:'recorded_stage_evidence',note:''};
 const panel=stageReport(data,'bids',record,vi.fn());
 expect(panel.textContent).toContain('PyDeface');
 expect(panel.textContent).toContain('2.1.0');
 expect(panel.textContent).toContain('Historical file inventory unrecorded');
 expect(panel.textContent).not.toContain('0 excluded');
});

it('lists stage outputs by short name with the full path available',()=>{
 const file={id:'f',path:'sub-s03/ses-01/func/sub-s03_ses-01_task-rest_run-1_bold.nii.gz',dataset_id:'raw',content_id:'sha256:h',stage_basis:'recorded_transformation'};
 const panel=stageReport(data,'bids',{...emptyStageRecord,stage:'bids',outputs:[file]},vi.fn());
 const button=Array.from(panel.querySelectorAll<HTMLButtonElement>('.stage-file-row button'))[0];
 expect(button.textContent).toBe('sub-s03_ses-01_task-rest_run-1_bold.nii.gz');
 expect(button.title).toBe(file.path);
 expect(panel.textContent).not.toContain('Use Current files');
});

it('only lists scans with evidence at the selected stage',async()=>{
 const {stageSubject}=await import('./stage-record');
 const scans={...data,entities:[{...scan,namespace:'raw',session:'01',task:'rest',run:'1'},{entity_key:'fmap',namespace:'raw',subject:'s03',session:'01',run:'1',suffix:'fieldmap'}]};
 const record={stage:'bids',subject:'s03',snapshot_kind:'recorded_stage_evidence',processing:[],inputs:[],findings:[],decisions:[],milestones:[],note:'',outputs:[{id:'f',path:'sub-s03/ses-01/fmap/sub-s03_ses-01_run-1_fieldmap.nii.gz',dataset_id:'raw',content_id:'sha256:hash'}]};
 expect(stageSubject(scans,'bids',record).entities.map(e=>e.entity_key)).toEqual(['fmap']);
 expect(stageSubject(scans,'current').entities).toHaveLength(2);
});

it('keeps provenance collapsed and review exclusions visible',()=>{
 const record={stage:'review',subject:'s03',processing:[],inputs:[],outputs:[],findings:[],decisions:[{entity_key:'scan',decision:'exclude',scope:'task_first_level',reason:'Timing issue',reviewer:'LB'}],milestones:[],snapshot_kind:'recorded_stage_evidence',note:''};
 const panel=stageReport(data,'review',record,vi.fn());
 expect(panel.querySelector<HTMLDetailsElement>('.stage-supporting')?.open).toBe(false);
 expect(panel.querySelector('.stage-changes')?.textContent).toContain('Timing issue');
 expect(panel.querySelector('.stage-changes')?.closest('details')).toBeNull();
});

it('shows one stage sentence and review needs, with inputs and outputs collapsed once',()=>{
 const record={stage:'review',subject:'s03',processing:[],inputs:[],outputs:[],findings:[{finding_type:'scan-review',evidence_json:'{"approval_required":"yes","approved":"no","flags":"high_motion"}'}],decisions:[],milestones:[],snapshot_kind:'recorded_stage_evidence',note:'',supporting_files:[{id:'receipt',path:'code/scan_decisions.tsv',dataset_id:'raw',content_id:'sha256:h',purpose:'Scan decisions'}]};
 const open=vi.fn(),panel=stageReport(data,'review',record,open);
 expect(panel.querySelector('.stage-overview')?.textContent).not.toContain('Inputs');
 expect(panel.querySelector('.stage-overview p')?.textContent).toBe('Record preprocessing retention separately from task-model exclusions.');
 expect(panel.querySelectorAll('.stage-io dt')).toHaveLength(4);
 expect(panel.querySelector('.stage-supporting')?.textContent).toContain('High motion is a review flag');
 expect(panel.querySelector('.stage-check-summary')?.textContent).toContain('1 needs approval');
 const button=Array.from(panel.querySelectorAll('button')).find(b=>b.textContent==='Scan decisions')!;
 button.click();expect(open).toHaveBeenCalledWith(record.supporting_files[0]);
});

it('offers derivative choices and reports selection changes',()=>{
 const choices=[{source_project:'derivatives/fMRIPrep-v2',active:true},{source_project:'derivatives/fMRIPrep-v3',active:false}];
 const change=vi.fn();
 const panel=stageReport(data,'fmriprep',{...emptyStageRecord,stage:'fmriprep',derivatives:choices,derivative:choices[0],in_derivative:true},vi.fn(),change);
 const select=panel.querySelector('select')!;
 expect(select.getAttribute('aria-label')).toBe('fMRIPrep derivative');
 expect(select.value).toBe(choices[0].source_project);
 select.value=choices[1].source_project;select.dispatchEvent(new Event('change'));
 expect(change).toHaveBeenCalledWith(choices[1].source_project);
});

it('states when a subject is outside the derivative instead of showing campaign progress',()=>{
 const panel=stageReport(data,'registration',{...emptyStageRecord,stage:'registration',derivative:{source_project:'derivatives/discovery',active:false},in_derivative:false},vi.fn());
 expect(panel.textContent).toContain('not in this derivative');
 expect(panel.textContent).not.toContain('Waiting for fMRIPrep');
 expect(panel.querySelector('.stage-approvals')).toBeNull();
});

it('marks an unverified registration ribbon before opening its overlays',()=>{
 const panel=stageReport(data,'registration',{...emptyStageRecord,stage:'registration',derivative:{source_project:'derivatives/discovery',active:false,reconstruction_verified:false},in_derivative:true},vi.fn());
 expect(panel.querySelector('[role="alert"]')?.textContent).toContain('not verified');
 expect(panel.textContent).not.toContain('Waiting for fMRIPrep');
});
