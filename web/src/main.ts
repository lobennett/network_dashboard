import {eventsStage} from './events-stage';
import {taskPreview} from './task-preview';
import {overviewPage,exclusionsPage,type Overview,type Exclusions} from './overview';
import {b0Panel,type B0Inventory,type B0Check} from './b0';
import "./styles.css";
import "./layout.css";
import { get, apiUrl, downloadPath } from "./api";
import { element, type RecordRow } from "./review";
import { renderScans, scanForDestination } from "./scans";
import { flywheelInventory } from "./flywheel";
import { stageReport, stageSubject, type StageRecord, type StageFile } from "./stage-record";
import { rawScans, scanOutcome, stages, type Subject, type Stage } from "./pipeline";
import { ScanInspector } from "./inspector";
import { initialScan, subjectSummary, reviewControls } from "./review-layout";
import { pipelineGuide } from "./pipeline-guide";
import { renderCoverage, type Coverage, type CoverageScan } from "./coverage";
import {trimPanel,type TrimSummary} from "./trim";
import {openRecordedFile} from "./document";
import { completionChecklist, type Completion } from "./completion";

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `<a class="skip-link" href="#review-page">Skip to content</a>
<header><a class="brand" href="#review">Network<span>Data review</span></a><nav class="page-nav" aria-label="Pages"><a href="#overview">Study</a><a href="#review" id="review-nav" hidden>Review data</a><a href="#exclusions">Analysis exports</a><a href="#pipeline">Guide</a></nav><span id="freshness" role="status">Snapshot not loaded</span></header>
<div id="connector-warning" role="status" hidden></div><div id="notice" role="alert"></div><div class="workspace" id="review-page"><aside><h2>Subjects</h2><nav id="subjects" aria-label="Subjects"></nav><p class="aside-note">Read-only review<br>Recorded in DataLad</p><a class="aside-help" href="/connect.html">Connection help</a></aside>
<main><div class="subject-heading"><div><h1 id="subject-title">Review data</h1></div><details class="download-menu"><summary>Download records</summary><div id="manifest-downloads" class="manifest-downloads"></div></details></div>
<details class="subject-status"><summary>Subject status and checks</summary><div id="subject-summary"></div><div id="subject-completion"></div></details><div id="workflow"></div><div id="stage-detail"></div><div id="source-content"></div>
<section class="review-workspace" aria-label="Scan review" hidden><div class="scan-section"><div class="scan-section-heading"><h2>Scans</h2><span id="scan-counts" class="muted"></span></div><div id="scan-list"></div></div><article id="inspector" aria-label="Selected scan"></article></section>
</main></div><main id="pipeline-page" hidden></main><nav class="study-tabs" id="study-tabs" aria-label="Study views" hidden><a href="#overview">Progress</a><a href="#coverage">Data completeness</a></nav><main id="coverage-page" hidden></main><main id="overview-page" hidden></main><main id="exclusions-page" hidden></main>`;
const find = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const inspector = new ScanInspector(find("inspector"), scan => chooseStage("current", scan));
const initialStage = new URL(location.href).searchParams.get("stage");
let active: Stage = stages.some(s => s.id === initialStage) ? initialStage as Stage : "current",
  historyStage: Stage = active === "current" ? "source" : active,
  data: Subject | undefined,
  selectedScan: RecordRow | undefined,
  request = 0;
let studyConnected=false;
let loadingSubject: string | undefined;
let selectedDerivative:string|undefined;
let stageRequest=0, stageRecord:StageRecord|undefined;
function stageData(value:Subject):Subject {
 return stageSubject(value,active,stageRecord);
}
function rememberSelection(){
 const url=new URL(location.href);url.searchParams.delete("focus");url.searchParams.set("stage",active);
 if(data?.entities[0]?.subject)url.searchParams.set("subject",String(data.entities[0].subject));
 if(selectedScan?.entity_key)url.searchParams.set("scan",String(selectedScan.entity_key));
 history.replaceState(null,"",url);
}
function refreshScanList() {
  if (!data) return;
  const value = stageData(data);
  find("scan-list").replaceChildren(
    renderScans(
      value,
      (scan) => {
        selectedScan = scan;
        rememberSelection();
        void inspector.show(value, scan, active, stageRecord?.derivative?.source_project);
        if (window.innerWidth < 1000)
          find("inspector").scrollIntoView({ block: "start" });
      },
      selectedScan,
      active,
    ),
  );
}
function chooseStage(stage: Stage, preferred?:RecordRow) {
  if(preferred)selectedScan=preferred;
  active = stage;
  if(stage!=="current")historyStage=stage;
  stageRecord=undefined;
  const current=++stageRequest;
  if (!data) return;
  rememberSelection();
  inspector.clear();
  const openStageFile=(file:StageFile,trace?:boolean)=>{
    if(!trace&&/\.(pdf|tsv|json|html|txt|csv|png|jpg)$/i.test(file.path)){void openRecordedFile(file.id,file.path);return;}
    document.querySelector<HTMLElement>(".review-workspace")!.hidden=false;
    void inspector.showArtifact(file,stage,trace);
    find("inspector").scrollIntoView({block:"start"});
  };
  find("scan-list").replaceChildren(element("p","Loading stage records…","muted"));
  find("scan-counts").textContent="";
  find("notice").textContent="";
  find("workflow").replaceChildren(reviewControls(stage, s => chooseStage(s), data, historyStage));
  find("stage-detail").replaceChildren(stageReport(data,stage,undefined,openStageFile));
  document.querySelector<HTMLElement>(".review-workspace")!.hidden = (stage === "source" || stage === "trim" || stage === "b0" || stage === "events");
  find("source-content").replaceChildren();
  const subjectOutputs=stage==="surfaces"||stage==="registration";
  document.querySelector(".review-workspace")!.classList.toggle("subject-outputs",subjectOutputs);
  const update=()=>{
    if(!data||current!==stageRequest)return;
    if(stageRecord?.in_derivative===false){find("scan-list").replaceChildren();inspector.clear();document.querySelector<HTMLElement>(".review-workspace")!.hidden=true;return;}
    const scans=rawScans(stageData(data));
    if(!subjectOutputs&&stage!=="source"&&!scans.some(s=>s.entity_key===selectedScan?.entity_key)){
      if(preferred)find("notice").textContent="This scan has no recorded file versions or findings at this stage.";
      else selectedScan=initialScan(stageData(data));
    }
    rememberSelection();
    refreshScanList();
    const selection=subjectOutputs?data.entities.find(e=>e.subject):selectedScan;
    if(selection&&stage!=="source"&&stage!=="trim"&&stage!=="b0"&&stage!=="events")void inspector.show(stageData(data),selection,stage,stageRecord?.derivative?.source_project);
    const outcomes=rawScans(stageData(data)).map(scan=>scanOutcome(stageData(data!),scan));
    find("scan-counts").textContent=["current","review"].includes(stage)?`${outcomes.filter(o=>o.pending).length} need review / ${outcomes.filter(o=>o.flagged).length} flagged`:"Stage-specific files and evidence";
  };
  if(stage==="current"){update();return;}
  const subject=String(data.entities.find(e=>e.subject)?.subject);
  void get<StageRecord>(`subjects/${encodeURIComponent(subject)}/stages/${stage}${["fmriprep","registration"].includes(stage)&&selectedDerivative?`?derivative=${encodeURIComponent(selectedDerivative)}`:""}`).then(record=>{
    if(!data||current!==stageRequest)return;
    if(record.snapshot_kind!=="recorded_stage_evidence")throw new Error("Stage records require connector 0.7.0 or newer.");
    stageRecord=record;
    find("stage-detail").replaceChildren(stageReport(data,stage,record,openStageFile,path=>{selectedDerivative=path||undefined;chooseStage(stage);}));
    if(stage==="source")find("source-content").append(flywheelInventory(stageData(data),prefix=>{
      const scan=scanForDestination(rawScans(data!),prefix);
      if(scan){chooseStage("bids",scan);}
      else find("notice").textContent="The planned destination has no indexed BIDS scan. Its source record remains available here.";
    }));
    if(stage==='events'){
      const host=element('div');find('source-content').append(host);host.append(element('p','Loading behavioral and event inventory…','muted'));
      void get<Coverage>(`coverage?subject=${encodeURIComponent(subject)}`).then(value=>{
        if(current!==stageRequest)return;
        host.replaceChildren(eventsStage(value,(scan,display)=>{const table=element('div');display.append(table);void taskPreview(table,`q=${encodeURIComponent(scan.prefix+'_')}&subject=${encodeURIComponent(subject)}&current=true`,()=>current===stageRequest&&table.isConnected);},file=>void openRecordedFile(file.id,file.path)));
      }).catch(error=>{if(current===stageRequest)host.replaceChildren(element('p',String(error),'gap'));});
    }
    if(stage==='b0'){
      const host=element('div');find('source-content').append(host);host.append(element('p','Loading B0 scan inventory…','muted'));
      void get<B0Inventory>(`subjects/${encodeURIComponent(subject)}/b0`).then(value=>{
        if(current!==stageRequest)return;
        host.replaceChildren(b0Panel(value,id=>get<B0Check>(`subjects/${encodeURIComponent(subject)}/b0/${encodeURIComponent(id)}`),file=>void openRecordedFile(file.id,file.path),file=>openStageFile(file)));
      }).catch(error=>{if(current===stageRequest)host.replaceChildren(element('p',`B0 checks unavailable: ${error}. Restart with connector 0.7.3 or newer.`,'gap'));});
    }
    if(stage==='trim'){
      const host=element('div');find('source-content').append(host);host.append(element('p','Loading pre/post global-signal counts…','muted'));
      void get<TrimSummary>(`subjects/${encodeURIComponent(subject)}/trim`).then(summary=>{
        if(current!==stageRequest)return;
        host.replaceChildren(trimPanel(summary,file=>void openRecordedFile(file.id,file.path)));
      }).catch(error=>{if(current===stageRequest)host.replaceChildren(element('p',`Trimming summary unavailable: ${error}. Restart with connector 0.7.1 or newer.`,'gap'));});
    }
    update();
  }).catch(error=>{
    if(current!==stageRequest)return;
    find("stage-detail").append(element("p",`Stage evidence unavailable: ${error}. Restart with connector 0.7.0 or newer. Current files remain available separately.`,"gap"));
    find("scan-list").replaceChildren();inspector.clear();
  });
}
async function chooseSubject(subject: string) {
  loadingSubject = subject;
  const current = ++request;
  stageRequest++;stageRecord=undefined;
  find("source-content").replaceChildren();
  data = undefined;
  selectedScan = undefined;
  inspector.clear();
  for (const id of ["workflow", "stage-detail", "scan-list", "subject-summary"])
    find(id).replaceChildren(element("p", "Loading…", "muted"));
  find("subject-title").textContent = `sub-${subject}`;
  find("scan-counts").textContent = "";
  find("notice").textContent = "";
  find("manifest-downloads").replaceChildren();
  find("subject-completion").replaceChildren();
  document
    .querySelectorAll<HTMLButtonElement>("#subjects button")
    .forEach((b) =>
      b.setAttribute("aria-current", String(b.dataset.subject === subject)),
    );
  try {
    const value = await get<Subject>(`subjects/${encodeURIComponent(subject)}`);
    if (current !== request) return;
    data = value;
    find("review-nav").hidden = value.entities.length === 0;
    route(false);
    const savedScan=new URL(location.href).searchParams.get("scan");
    const focus=new URL(location.href).searchParams.get('focus');
    selectedScan=(focus?scanForDestination(rawScans(value),focus):undefined)??value.entities.find(e=>e.entity_key===savedScan)??initialScan(value);
    find("subject-summary").replaceChildren(subjectSummary(value));
    void get<Completion>(`subjects/${encodeURIComponent(subject)}/completion`)
      .then((checklist) => {
        if (current === request)
          find("subject-completion").replaceChildren(
            completionChecklist(checklist, chooseStage),
          );
      })
      .catch((error) => {
        if (current === request)
          find("subject-completion").replaceChildren(
            element(
              "p",
              `Checklist unavailable: ${error}. Restart with the current connector version.`,
              "gap",
            ),
          );
      });
    const downloads = find("manifest-downloads");
    downloads.replaceChildren();
    for (const [format, label] of [
      ["tsv", "Scan manifest (TSV)"],
      ["json", "Provenance bundle (JSON)"],
    ]) {
      const link = element("a", label);
      link.href = '#';
      link.onclick = event => {event.preventDefault();void downloadPath(
        `subjects/${encodeURIComponent(subject)}/manifest?format=${format}`,`sub-${subject}_manifest.${format}`
      ).catch(error=>{find('notice').textContent=String(error);});};
      downloads.append(link);
    }
    const outcomes = rawScans(data).map((scan) => scanOutcome(value, scan));
    find("scan-counts").textContent =
      `${outcomes.filter((o) => o.pending).length} need review / ${outcomes.filter((o) => o.flagged).length} flagged`;
    chooseStage(active);
  } catch (error) {
    if (current === request) find("notice").textContent = String(error);
  } finally {
    if(current===request){loadingSubject=undefined;route(!data);}
  }

}
async function start() {
  try {
    const [metadata, subjects] = await Promise.all([
      get<RecordRow>("metadata"),
      get<{ subject: string }[]>("subjects"),
    ]);
    studyConnected=true;
    const update = () => {
      const warning = find("connector-warning");
      const outdated = !Array.isArray(metadata.capabilities) || !metadata.capabilities.includes("approved_analysis_exports");
      warning.hidden = !outdated && metadata.file_access !== "local";
      if (outdated) {
        const link = element("a", "Get the updated connection command"); link.href = "/connect.html";
        warning.replaceChildren(document.createTextNode("Your connector needs an update for analysis exports and historical images. "), link);
      } else if (metadata.file_access === "local") {
        const link = element("a", "Connect to Oak"); link.href = "/connect.html";
        warning.replaceChildren(document.createTextNode("Local files only. Files not downloaded cannot open in this session. "), link);
      }
      const built = Date.parse(String(metadata.built_at ?? "")),
        valid = Number.isFinite(built);
      const old = metadata.stale || !valid || Date.now() - built > 900_000;
      find("freshness").textContent =
        `${metadata.data_mode === "synthetic" ? "Synthetic / " : ""}${old ? "Snapshot (not live)" : "Snapshot"}: ${valid ? new Date(built).toLocaleString() : "time unknown"}${metadata.file_access === "oak" ? " · Oak files on demand" : metadata.file_access === "local" ? " · Local files only" : ""}`;
    };
    update();
    window.setInterval(update, 60_000);
    find("subjects").replaceChildren();
    subjects.sort((a, b) => a.subject.localeCompare(b.subject, "en", { numeric: true }));
    for (const { subject } of subjects) {
      const button = element("button", `sub-${subject}`);
      button.dataset.subject = subject;
      button.onclick = () => void chooseSubject(subject);
      find("subjects").append(button);
    }
    if (subjects.length) {
      const savedSubject=new URL(location.href).searchParams.get("subject");
      await chooseSubject(subjects.find(s=>s.subject===savedSubject)?.subject??subjects[0].subject);

    } else
      find("notice").textContent =
        "No subjects indexed. Build records from the canonical study first.";
    route();
  } catch (error) {
    const unreachable = !!import.meta.env.VITE_API_BASE_URL && error instanceof TypeError;
    find("notice").textContent = unreachable
      ? "Cannot reach the local connector. Keep its Terminal command running. In this website’s browser settings, allow Local network access, then click Connect to local study again."
      : `Cannot load the study: ${error}`;
    find("freshness").textContent = unreachable ? "Connector unreachable" : "Index unavailable";
  }
}
if (import.meta.env.VITE_API_BASE_URL) {
  find("freshness").textContent = "Not connected";
  const connect = element("button", "Connect to local study");
  connect.onclick = async () => {
    connect.disabled = true;
    await start();
    connect.disabled = false;
    if (studyConnected) connection.remove();
  };
  const connection = element("section", undefined, "connection");
  const instructions = element("a", "Get your connection command");
  instructions.href = "/connect.html";
  const actions = element("div", undefined, "connection-actions");
  actions.append(instructions, connect);
  connection.append(
    element("h2", "Connect through Sherlock"),
    element(
      "p",
      "Get your personalized command, run it in Terminal, then return here and connect. Allow local-network access if your browser asks.",
    ),
    actions,
    element(
      "p",
      "Study records and images travel directly from your local service to this browser. Vercel hosts only the interface.",
      "muted",
    ),
  );
  const connectionPage = element("main");
  connectionPage.append(connection);
  app.insertBefore(connectionPage, find("review-page"));
} else {
  void start();
}

find("pipeline-page").append(
  pipelineGuide((stage) => {
    location.hash = "review";
    chooseStage(stage);
  }),
);
let coverageRequest = 0;
async function showCoverage() {
  const request = ++coverageRequest;
  const host = find("coverage-page");
  if (!data) {
    const link = element("a", "Connect on Review data");
    link.href = "#review";
    host.replaceChildren(
      element("h1", "Data completeness"),
      element(
        "p",
        "Connect to the local study to inspect its recorded inventory.",
      ),
      link,
    );
    return;
  }
  host.replaceChildren(
    element("p", "Comparing recorded scan expectations with tracked files…"),
  );
  try {
    const inventory = await get<Coverage>("coverage");
    if (request !== coverageRequest) return;
    host.replaceChildren(
      renderCoverage(
        inventory,
        async (scan: CoverageScan, analysis: boolean) => {
          location.hash = "review";
          await chooseSubject(scan.subject);
          const found =
            data &&
            scanForDestination(
              rawScans(data),
              scan.prefix + "_" + String(scan.suffix),
            );
          if (found) {
            selectedScan = found;
            refreshScanList();
            chooseStage("current",found);
          } else
            find("notice").textContent =
              "This expected scan has no indexed scan record. See Data completeness for its missing filenames.";
        },
      ),
    );
  } catch (error) {
    if (request === coverageRequest)
      host.replaceChildren(element("p", String(error), "gap"));
  }
}
let studyPageRequest=0;
async function showStudyPage(){
 const kind=location.hash==='#exclusions'?'exclusions':'overview',host=find(`${kind}-page`),current=++studyPageRequest;
 if(!studyConnected){host.replaceChildren(element('h1',kind==='overview'?'Study progress':'Analysis exports'),element('p','Connect to your local study using the connection panel above.','muted'));return;}
 host.replaceChildren(element('p','Loading recorded study snapshot…','muted'));
 const select=async(subject:string,stage:Stage)=>{location.hash='review';const loading=chooseSubject(subject),selection=request;await loading;if(selection===request&&data?.entities.some(e=>e.subject===subject))chooseStage(stage);};
 try{
  if(kind==='overview'){const value=await get<Overview>('overview');if(current===studyPageRequest)host.replaceChildren(overviewPage(value,select));}
  else {const value=await get<Exclusions>('exclusions');if(current===studyPageRequest)host.replaceChildren(exclusionsPage(value,select));}
 }catch(error){if(current===studyPageRequest)host.replaceChildren(element('p',`Study snapshot unavailable: ${error}. Restart using the current command on Connection help.`,'gap'));}
}
function route(refresh = true) {
 const requested=location.hash.slice(1).replace(/-page$/, "");
 const page=requested==='review'&&(data?.entities.length||loadingSubject)?'review':['overview','exclusions','pipeline','coverage'].includes(requested)?requested:'overview';
 for(const id of ['review','pipeline','coverage','overview','exclusions'])find(`${id}-page`).hidden=id!==page;
 if(refresh&&page==='coverage')void showCoverage();
 if(refresh&&(page==='overview'||page==='exclusions'))void showStudyPage();
 document.title=`${({review:'Review data',pipeline:'Pipeline guide',coverage:'Data completeness',overview:'Study progress',exclusions:'Analysis exports'} as Record<string,string>)[page]} · Network`;
 // Data completeness lives under Study as a secondary tab.
 const study=page==='overview'||page==='coverage';find('study-tabs').hidden=!study;
 document.querySelectorAll<HTMLAnchorElement>('.study-tabs a').forEach(a=>a.setAttribute('aria-current',a.hash===`#${page}`?'page':'false'));
 document.querySelectorAll<HTMLAnchorElement>('.page-nav a').forEach(a=>a.setAttribute('aria-current',a.hash===`#${study?'overview':page}`?'page':'false'));
 find(`${page}-page`).tabIndex=-1;
 const skip=document.querySelector<HTMLAnchorElement>('.skip-link')!;skip.href=`#${page}-page`;
 skip.onclick=()=>find(`${page}-page`).focus({preventScroll:true});
 if(refresh)window.scrollTo(0,0);
}
window.addEventListener("hashchange", () => route(!location.hash.endsWith("-page")));
route();
