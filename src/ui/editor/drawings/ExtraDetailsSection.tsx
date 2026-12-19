import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  IMPORTED_EXTRA_FIELDS_SECTION_ID,
  updateTraceableStringWithInvalidation,
  type TechPackProject,
} from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import { DRAWINGS_STEP } from '../../copy/terms';
import {
  addExtraField,
  addExtraSection,
  removeExtraField,
  removeExtraSection,
  setExtraFieldValue,
  updateExtraField,
} from './drawingChanges';

const now = () => new Date().toISOString();

export function ExtraDetailsSection({
  project,
  isReadOnly,
  actorId,
  onChange,
}: {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
}) {
  const [newTitle, setNewTitle] = useState('');
  const [editingImported, setEditingImported] = useState<{ id: string; text: string } | null>(null);
  const [status, setStatus] = useState('');

  const handleAddSection = () => {
    if (isReadOnly || !newTitle.trim()) return;
    const { project: next, created } = addExtraSection(project, newTitle, '', actorId, now());
    onChange(next);
    setNewTitle('');
    setStatus(`Added section ${created.title}.`);
  };

  return (
    <section aria-labelledby="drawings-extras-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
      <StatusMessage message={status} tone="info" visuallyHidden />

      <div className="flex flex-col gap-1">
        <h3 id="drawings-extras-title" className="text-body font-bold">
          {DRAWINGS_STEP.extraDetailsTitle} ({project.customSections.length})
        </h3>
        <p className="text-[15px] text-muted">{DRAWINGS_STEP.extraDetailsHelp}</p>
      </div>

      {!isReadOnly && (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={event => {
            event.preventDefault();
            handleAddSection();
          }}
        >
          <div className="min-w-56 flex-1">
            <TextField
              label="New section title"
              placeholder="e.g. Wash notes or Trim instructions"
              value={newTitle}
              maxLength={100}
              onChange={setNewTitle}
            />
          </div>
          <Button type="submit" size="small" isDisabled={!newTitle.trim()}>
            {DRAWINGS_STEP.addSection}
          </Button>
        </form>
      )}

      {project.customSections.length === 0 ? (
        <p className="text-[15px] text-muted">{DRAWINGS_STEP.noExtraDetails}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {project.customSections.map(sec => (
            <article key={sec.id} className="flex flex-col gap-4 rounded-card bg-raised p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4
                  id={sec.id === IMPORTED_EXTRA_FIELDS_SECTION_ID ? sec.id : undefined}
                  tabIndex={-1}
                  className="text-body font-bold [overflow-wrap:anywhere]"
                >
                  {sec.title}
                </h4>
                {!isReadOnly && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="small"
                      onPress={() => onChange(addExtraField(project, sec.id, actorId, now()))}
                    >
                      {DRAWINGS_STEP.addField}
                    </Button>
                    <Button
                      size="small"
                      variant="quiet"
                      onPress={() => onChange(removeExtraSection(project, sec.id, now()))}
                    >
                      Remove section
                    </Button>
                  </div>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {sec.fields.map(fld => {
                  const isImportedMulti =
                    sec.id === IMPORTED_EXTRA_FIELDS_SECTION_ID &&
                    (fld.fieldType === 'text' || fld.fieldType === 'notes');
                  return (
                    <div key={fld.id} className="flex flex-col gap-3 rounded-card bg-surface p-3">
                      <div className="flex items-end justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <TextField
                            label="Field name"
                            value={fld.label}
                            maxLength={100}
                            isReadOnly={isReadOnly}
                            onChange={label =>
                              onChange(updateExtraField(project, sec.id, fld.id, { label }, now()))
                            }
                          />
                        </div>
                        {!isReadOnly && (
                          <Button
                            size="small"
                            variant="quiet"
                            className="text-danger"
                            aria-label={`Delete field ${fld.label}`}
                            onPress={() => onChange(removeExtraField(project, sec.id, fld.id, now()))}
                          >
                            <Trash2 aria-hidden className="size-4" />
                            Delete
                          </Button>
                        )}
                      </div>
                      {isImportedMulti ? (
                        <TextField
                          label={`Value for ${fld.label}`}
                          multiline
                          value={editingImported?.id === fld.id ? editingImported.text : fld.value.value ?? ''}
                          isReadOnly={isReadOnly}
                          onChange={text => {
                            setEditingImported({ id: fld.id, text });
                            const value = updateTraceableStringWithInvalidation(fld.value, text, actorId, now());
                            if (value !== fld.value) {
                              onChange(updateExtraField(project, sec.id, fld.id, { value }, now()));
                            }
                          }}
                          onBlur={() => setEditingImported(null)}
                        />
                      ) : (
                        <TextField
                          label={`Value for ${fld.label}`}
                          value={fld.value.value ?? ''}
                          isReadOnly={isReadOnly}
                          onChange={text =>
                            onChange(setExtraFieldValue(project, sec.id, fld.id, text, actorId, now()))
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
