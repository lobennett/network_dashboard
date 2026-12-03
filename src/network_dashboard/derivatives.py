"""Read derivative identities supplied by the network_fmri index producer."""
import json


def derivatives(db):
    row = db.execute("SELECT value FROM metadata WHERE key='fmriprep_derivatives'").fetchone()
    return json.loads(row[0]) if row else []


def companion_paths(entry):
    return [item['path'] for group in ('reviews', 'registrations') for item in entry[group]]


def finding_belongs(finding, entry):
    return any(str(finding.get('evidence_path') or '').startswith(path + '/')
               for path in companion_paths(entry))


def campaign_findings(db, findings):
    entries = derivatives(db)
    if not entries:
        return findings
    named = [entry for entry in entries if not entry['active']]
    return [finding for finding in findings if not any(finding_belongs(finding, entry) for entry in named)]


def campaign_files(db, files):
    """Keep named review sources out of the existing current-file views."""
    from .records import rows
    entries = [entry for entry in derivatives(db) if not entry['active']]
    if not entries:
        return files
    paths = {path for entry in entries for path in [entry['source_project'], *companion_paths(entry)]}
    keys = {entry['dataset_key'] for entry in entries}
    keys.update(row['kind'][8:] for row in rows(db, "SELECT path,kind FROM artifacts WHERE kind LIKE 'dataset:%'")
                if row['path'] in paths)
    return [file for file in files if file['dataset_id'] not in keys]
