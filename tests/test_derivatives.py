"""Viewer selection follows network_fmri's dashboard-records companion paths."""
import json
import sqlite3

import pytest
from test_api import study, client


@pytest.fixture
def derivatives(study):
    entries = []
    with sqlite3.connect(study[1]) as db:
        db.execute('ALTER TABLE findings ADD COLUMN evidence_path TEXT')
        db.execute('CREATE TABLE artifact_observations (artifact_id TEXT,commit_hash TEXT,availability TEXT)')
        for n, name in enumerate(('v2', 'v3', 'discovery')):
            source = f'derivatives/fMRIPrep-{name}'
            key = 'shared' if n == 0 else f'shared@{source}'
            review, registration = source + '+review', f'derivatives/fmriprepviz-{name}'
            entries.append(dict(source_project=source, active=n == 0, dataset_key=key,
                                source_key=None if n == 0 else key, source_layout='bids' if n == 2 else 'zip',
                                reviews=[dict(path=review, status='success')],
                                registrations=[dict(path=registration, status='success')],
                                reconstruction_verified=False if n == 2 else None))
            for offset, (dataset, path, filename) in enumerate(((key, source, 'sub-s03/sub-s03_bold.nii.gz'),
                    (name + '-review', review, 'sub-s03.html'),
                    (name + '-reg', registration, 'sub-s03/sub-s03_desc-registration.html'))):
                db.execute('INSERT INTO artifacts VALUES (?,?,?,?,?)', (100 + n * 3 + offset, path, 'dataset:' + dataset, 'dataset', None))
                identity = name + '-' + str(offset)
                db.execute('INSERT INTO artifact_versions VALUES (?,?,?,?,?)', (identity, dataset, filename, 'sha256:' + identity, '{}'))
                db.execute('INSERT INTO artifact_observations VALUES (?,?,?)', (identity, None if n == 2 and offset == 0 else 'commit', 'available'))
            for kind, path in (('fmriprep-output-check', review), ('registration-output', registration)):
                db.execute('INSERT INTO findings VALUES (?,?,?,?)', ('scan', kind,
                    json.dumps(dict(source_project=source, source_key=key, active_campaign=n == 0,
                                    reconstruction_verified=n != 2)), path + '/code/network_fmri/receipt.json'))
        db.execute('INSERT INTO metadata VALUES (?,?)', ('fmriprep_derivatives', json.dumps(entries)))
        db.execute('INSERT INTO metadata VALUES (?,?)', ('active_projects', json.dumps({'fmriprep': {'path': entries[0]['source_project']}})))
        db.execute("INSERT INTO entities VALUES ('other','s04',NULL,NULL)")
        db.execute("INSERT INTO decisions VALUES ('scan','output','yes')")
    return entries


def test_old_index_stage_contract_is_unchanged(study):
    value = client(study).get('/api/subjects/s03/stages/fmriprep').json()
    assert 'derivatives' not in value
    assert value['outputs'] == []
    assert value['reference'] is None


@pytest.mark.parametrize('stage,expected', [('fmriprep', {'v3-0', 'v3-1'}), ('registration', {'v3-2'})])
def test_selection_isolates_same_datalad_id_and_companion_evidence(study, derivatives, stage, expected):
    c = client(study)
    path = derivatives[1]['source_project']
    value = c.get(f'/api/subjects/s03/stages/{stage}', params={'derivative': path}).json()
    assert {f['id'] for f in value['outputs']} == expected
    assert len(value['findings']) == 1
    assert json.loads(value['findings'][0]['evidence_json'])['source_project'] == path
    assert value['processing'] == value['milestones'] == value['decisions'] == []
    files = c.get('/api/artifacts', params={'subject': 's03', 'stage': stage, 'derivative': path}).json()
    assert {f['id'] for f in files} == expected
    active = c.get(f'/api/subjects/s03/stages/{stage}').json()
    assert active['derivative']['active'] is True
    assert all(f['id'].startswith('v2-') for f in active['outputs'])
    if stage == 'registration':
        assert active['decisions'] == [{'entity_key': 'scan', 'scope': 'output', 'decision': 'yes'}]


def test_plain_source_and_absent_subject(study, derivatives):
    c = client(study)
    path = derivatives[2]['source_project']
    value = c.get('/api/subjects/s03/stages/fmriprep', params={'derivative': path}).json()
    assert {f['id'] for f in value['outputs']} == {'discovery-0', 'discovery-1'}
    absent = c.get('/api/subjects/s04/stages/registration', params={'derivative': path}).json()
    assert absent['in_derivative'] is False
    assert absent['outputs'] == absent['findings'] == []
    assert c.get('/api/subjects/s03/stages/fmriprep', params={'derivative': 'missing'}).status_code == 400


def test_current_subject_does_not_mix_named_findings(study, derivatives):
    value = client(study).get('/api/subjects/s03').json()
    assert len(value['findings']) == 2
    assert all(json.loads(f['evidence_json'])['active_campaign'] for f in value['findings'])


def test_current_file_search_excludes_named_sources(study, derivatives):
    files = client(study).get('/api/artifacts', params={'subject': 's03'}).json()
    assert {f['id'] for f in files} == {'v2-0', 'v2-1', 'v2-2'}


def test_named_inventory_does_not_change_analysis_candidates():
    from test_exports import database
    from network_dashboard.exports import analysis_manifest
    db = database()
    before = analysis_manifest(db, 'task_first_level')
    path = 'derivatives/fMRIPrep-v3'
    db.execute('INSERT INTO metadata VALUES (?,?)', ('fmriprep_derivatives', json.dumps([
        dict(source_project=path, active=False, dataset_key='shared@' + path, reviews=[], registrations=[])])))
    db.execute('INSERT INTO artifact_versions VALUES (?,?,?,?)',
               ('named', 'shared@' + path, 'sub-s03_ses-01_task-goNogo_run-1_space-T1w_desc-preproc_bold.nii.gz', 'sha256:named'))
    db.execute('INSERT INTO artifact_observations VALUES (?,?,?)', ('named', 'named-commit', 'available'))
    assert analysis_manifest(db, 'task_first_level')['scans'] == before['scans']


def test_named_findings_do_not_satisfy_campaign_overview(study, derivatives):
    c = client(study)
    with sqlite3.connect(study[1]) as db:
        db.execute('DELETE FROM findings WHERE evidence_path LIKE ?', (derivatives[0]['reviews'][0]['path'] + '/%',))
        db.execute('DELETE FROM findings WHERE evidence_path LIKE ?', (derivatives[0]['registrations'][0]['path'] + '/%',))
        db.execute("DELETE FROM stage_attempts")
        db.executemany('INSERT INTO stage_attempts VALUES (?,?,?)', [('fmriprep-complete', 'sub-s03', 'success'), ('fmriprepviz', 'sub-s03', 'success')])
    assert c.get('/api/overview').json()['subjects'][0]['status'] == 'Incomplete'


def test_active_default_keeps_campaign_record(study, derivatives):
    c = client(study)
    with sqlite3.connect(study[1]) as db:
        db.execute('INSERT INTO findings VALUES (?,?,?,?)', ('scan', 'final-output-review', '{}',
                                                            'code/network_fmri/output_review/sub-s03.json'))
    value = c.get('/api/subjects/s03/stages/registration').json()
    assert 'final-output-review' in {f['finding_type'] for f in value['findings']}
    assert 'in_derivative' not in value
    pending = c.get('/api/subjects/s04/stages/fmriprep').json()
    assert pending['derivative']['active'] is True
    assert 'in_derivative' not in pending
