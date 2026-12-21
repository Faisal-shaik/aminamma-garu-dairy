import { useMemo, useState } from 'react';
import { Archive, Edit2, Layers, Plus, Search, Trash2, UserPlus, X } from 'lucide-react';
import { getTodayIST } from '../../../utils/istDate';
import { formatDate, formatDbError } from '../../../utils/formatters';
import {
  assignBuffaloToBatch,
  safelyRemoveOrArchiveBatch,
  saveBuffaloBatch,
} from '../../../services/milkInventoryService';
import { ConfirmDialog } from '../../common/ConfirmDialog';

export function BatchManagerTab({
  buffaloes,
  batches,
  batchMembers,
  profileId,
  toast,
  onRefresh,
  onOpenBuffaloProfile,
}) {
  const [search, setSearch] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [editingBatch, setEditingBatch] = useState(null);
  const [batchForm, setBatchForm] = useState({ name: '', description: '' });
  const [saving, setSaving] = useState(false);

  const [assignIds, setAssignIds] = useState([]);
  const [effectiveDate, setEffectiveDate] = useState(getTodayIST());
  const [assignConflictConfirm, setAssignConflictConfirm] = useState(false);

  const [removeTarget, setRemoveTarget] = useState(null); // { buffaloId, label }
  const [batchDeleteTarget, setBatchDeleteTarget] = useState(null); // { batch, hardDelete }

  const activeBuffaloes = useMemo(
    () => buffaloes.filter((b) => b.is_active !== false),
    [buffaloes]
  );

  const currentBatchByBuffalo = useMemo(() => {
    const map = new Map();
    for (const m of batchMembers || []) {
      if (m.is_current && m.buffalo_id) {
        const bObj = batches.find((b) => b.id === m.batch_id);
        if (bObj) map.set(m.buffalo_id, bObj);
      }
    }
    return map;
  }, [batchMembers, batches]);

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter((b) => {
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        (b.description || '').toLowerCase().includes(q)
      );
    });
  }, [batches, search]);

  const selectedBatch =
    batches.find((b) => b.id === selectedBatchId) || filteredBatches[0] || null;

  const currentMembersOfSelected = useMemo(() => {
    if (!selectedBatch) return [];
    const memberIds = new Set(
      batchMembers
        .filter((m) => m.batch_id === selectedBatch.id && m.is_current)
        .map((m) => m.buffalo_id)
    );
    return buffaloes.filter((b) => memberIds.has(b.id));
  }, [selectedBatch, batchMembers, buffaloes]);

  const historicalAssignmentsOfSelected = useMemo(() => {
    if (!selectedBatch) return [];
    return batchMembers.filter((m) => m.batch_id === selectedBatch.id && !m.is_current);
  }, [selectedBatch, batchMembers]);

  const handleSaveBatch = async (e) => {
    e.preventDefault();
    if (saving || !batchForm.name.trim()) return;
    setSaving(true);
    try {
      const saved = await saveBuffaloBatch(
        {
          id: editingBatch?.id || null,
          name: batchForm.name,
          description: batchForm.description,
          is_active: true,
        },
        profileId
      );
      toast.success(editingBatch ? 'Batch updated.' : 'Batch created.');
      setEditingBatch(null);
      setBatchForm({ name: '', description: '' });
      setSelectedBatchId(saved.id);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save batch.'));
    } finally {
      setSaving(false);
    }
  };

  const executeBulkAssign = async () => {
    if (!selectedBatch || assignIds.length === 0) return;
    setSaving(true);
    try {
      for (const buffaloId of assignIds) {
        await assignBuffaloToBatch(
          buffaloId,
          selectedBatch.id,
          effectiveDate,
          `Assigned to ${selectedBatch.name}`
        );
      }
      toast.success(`Assigned ${assignIds.length} buffalo(es) to ${selectedBatch.name}.`);
      setAssignIds([]);
      setAssignConflictConfirm(false);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not assign buffaloes cleanly.'));
    } finally {
      setSaving(false);
    }
  };

  const handleAssignSubmit = () => {
    if (!selectedBatch || assignIds.length === 0) return;
    const movingFromOther = assignIds.some((id) => {
      const curr = currentBatchByBuffalo.get(id);
      return curr && curr.id !== selectedBatch.id;
    });
    if (movingFromOther) {
      setAssignConflictConfirm(true);
      return;
    }
    executeBulkAssign();
  };

  const confirmRemoveMember = async () => {
    if (!removeTarget) return;
    setSaving(true);
    try {
      await assignBuffaloToBatch(removeTarget.buffaloId, null, getTodayIST(), 'Removed from batch');
      toast.success('Buffalo removed from batch cleanly.');
      setRemoveTarget(null);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not remove buffalo.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmBatchRemoval = async () => {
    if (!batchDeleteTarget) return;
    setSaving(true);
    try {
      const result = await safelyRemoveOrArchiveBatch(
        batchDeleteTarget.batch.id,
        batchDeleteTarget.hardDelete
      );
      toast.success(
        result === 'archived'
          ? 'Batch archived cleanly. Milk history preserved.'
          : 'Batch deleted safely. Previous milk records kept intact.'
      );
      setBatchDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      toast.error(formatDbError(err, 'Batch update failed.'));
    } finally {
      setSaving(false);
    }
  };

  const fieldCls =
    'w-full min-w-0 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none';

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-3 gap-6 items-start">
        {/* Left: Create/Edit + List */}
        <div className="space-y-4">
          <form
            onSubmit={handleSaveBatch}
            className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-5 space-y-3 shadow-xs"
          >
            <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#B8754B]" />
              {editingBatch ? 'Edit Batch' : 'Create Custom Batch'}
            </h2>
            <input
              placeholder="e.g. Batch 1 / High Yielders"
              value={batchForm.name}
              onChange={(e) => setBatchForm({ ...batchForm, name: e.target.value })}
              className={fieldCls}
              required
            />
            <textarea
              rows={2}
              placeholder="Batch description (optional)"
              value={batchForm.description}
              onChange={(e) => setBatchForm({ ...batchForm, description: e.target.value })}
              className={fieldCls}
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl bg-[#173D32] py-2.5 text-xs font-bold text-white hover:bg-[#102B24] cursor-pointer"
              >
                {editingBatch ? 'Update Batch' : 'Create Batch'}
              </button>
              {editingBatch && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingBatch(null);
                    setBatchForm({ name: '', description: '' });
                  }}
                  className="rounded-xl border border-[#173D32]/20 px-3 py-2.5 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="h-4 w-4 text-[#4A554E] absolute left-3 top-3" />
              <input
                placeholder="Search batches..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${fieldCls} pl-9`}
              />
            </div>

            <div className="space-y-2 max-h-96 overflow-y-auto">
              {filteredBatches.map((bt) => {
                const count = batchMembers.filter((m) => m.batch_id === bt.id && m.is_current).length;
                const isSel = selectedBatch?.id === bt.id;
                return (
                  <div
                    key={bt.id}
                    onClick={() => setSelectedBatchId(bt.id)}
                    className={`rounded-2xl border p-3 cursor-pointer transition ${
                      isSel
                        ? 'border-[#173D32] bg-[#DCE7D9]/45'
                        : 'border-[#173D32]/10 bg-[#F8F5EC]/60 hover:bg-[#DCE7D9]/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-sm text-[#102B24]">
                        {bt.name}
                        {bt.is_active === false && (
                          <span className="ml-2 text-[10px] font-bold text-amber-700">(Archived)</span>
                        )}
                      </p>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#173D32]">
                        {count} active
                      </span>
                    </div>
                    {bt.description && <p className="text-xs text-[#4A554E] mt-1">{bt.description}</p>}
                    <div className="flex flex-wrap gap-3 mt-2 pt-2 border-t border-[#173D32]/10 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingBatch(bt);
                          setBatchForm({ name: bt.name, description: bt.description || '' });
                        }}
                        className="inline-flex items-center gap-1 text-[#173D32] hover:underline cursor-pointer"
                      >
                        <Edit2 className="h-3 w-3" /> Edit
                      </button>
                      {bt.is_active !== false && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setBatchDeleteTarget({ batch: bt, hardDelete: false });
                          }}
                          className="inline-flex items-center gap-1 text-[#8F5430] hover:underline cursor-pointer"
                        >
                          <Archive className="h-3 w-3" /> Archive
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setBatchDeleteTarget({ batch: bt, hardDelete: true });
                        }}
                        className="inline-flex items-center gap-1 text-red-700 hover:underline cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" /> Delete
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredBatches.length === 0 && (
                <p className="text-xs text-[#4A554E] text-center py-4">No batches found.</p>
              )}
            </div>
          </div>
        </div>

        {/* Right: Selected Batch Members & Move/Add Buffaloes */}
        <div className="lg:col-span-2 space-y-4">
          {!selectedBatch ? (
            <div className="rounded-3xl bg-white border border-[#173D32]/12 p-8 text-center text-sm text-[#4A554E]">
              Create or select a batch on the left to manage buffaloes.
            </div>
          ) : (
            <>
              {selectedBatch.is_active !== false && (
                <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-6 space-y-4 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-lg font-bold text-[#102B24]">
                        Add or Move Buffaloes into {selectedBatch.name}
                      </h3>
                      <p className="text-xs text-[#4A554E]">
                        Previous milk collection history always remains associated with original historical batches.
                      </p>
                    </div>
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setEffectiveDate(e.target.value)}
                      className="rounded-xl border border-[#173D32]/20 bg-white px-3 py-1.5 text-xs font-semibold"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto p-1">
                    {activeBuffaloes
                      .filter((b) => currentBatchByBuffalo.get(b.id)?.id !== selectedBatch.id)
                      .map((buf) => {
                        const checked = assignIds.includes(buf.id);
                        const currBatch = currentBatchByBuffalo.get(buf.id);
                        return (
                          <label
                            key={buf.id}
                            className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs cursor-pointer ${
                              checked
                                ? 'border-[#173D32] bg-[#DCE7D9]/55'
                                : 'border-[#173D32]/15 bg-[#F8F5EC]/50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setAssignIds((prev) =>
                                  e.target.checked
                                    ? [...prev, buf.id]
                                    : prev.filter((id) => id !== buf.id)
                                )
                              }
                              className="mt-0.5"
                            />
                            <div className="min-w-0">
                              <p className="font-bold text-[#102B24]">
                                {buf.buffalo_number} {buf.buffalo_name ? `- ${buf.buffalo_name}` : ''}
                              </p>
                              <p className="text-[11px] text-[#4A554E]">
                                {currBatch ? `Currently in: ${currBatch.name}` : 'Unassigned'}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                  </div>

                  <button
                    type="button"
                    disabled={saving || assignIds.length === 0}
                    onClick={handleAssignSubmit}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#102B24] disabled:opacity-50 cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" /> Assign Selected ({assignIds.length})
                  </button>
                </div>
              )}

              <div className="rounded-3xl bg-white border border-[#173D32]/12 p-4 sm:p-6 space-y-4 shadow-xs">
                <h3 className="font-display text-lg font-bold text-[#102B24]">
                  Current Buffaloes in {selectedBatch.name} ({currentMembersOfSelected.length})
                </h3>
                {currentMembersOfSelected.length === 0 ? (
                  <p className="text-xs text-[#4A554E]">No buffaloes currently assigned to this batch.</p>
                ) : (
                  <div className="grid sm:grid-cols-2 gap-3">
                    {currentMembersOfSelected.map((buf) => (
                      <div
                        key={buf.id}
                        className="rounded-2xl border border-[#173D32]/15 bg-[#F8F5EC]/60 p-3 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenBuffaloProfile?.(buf.id)}
                          className="text-left min-w-0 cursor-pointer"
                        >
                          <p className="font-bold text-sm text-[#102B24] hover:underline">
                            {buf.buffalo_number} {buf.buffalo_name ? `- ${buf.buffalo_name}` : ''}
                          </p>
                          <p className="text-xs text-[#4A554E]">Breed: {buf.breed}</p>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveTarget({
                              buffaloId: buf.id,
                              label: `${buf.buffalo_number}${buf.buffalo_name ? ` (${buf.buffalo_name})` : ''}`,
                            })
                          }
                          className="p-2 rounded-lg text-red-700 hover:bg-red-50 cursor-pointer"
                          title="Remove from batch"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {historicalAssignmentsOfSelected.length > 0 && (
                  <div className="pt-4 border-t border-gray-100 space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[#4A554E]">
                      Past Assignments ({historicalAssignmentsOfSelected.length})
                    </h4>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {historicalAssignmentsOfSelected.slice(0, 15).map((h) => (
                        <div key={h.id} className="text-xs text-[#4A554E] flex justify-between">
                          <span>
                            {h.buffaloes?.buffalo_number || 'Buffalo'}{' '}
                            {h.buffaloes?.buffalo_name ? `(${h.buffaloes.buffalo_name})` : ''}
                          </span>
                          <span>
                            {formatDate(h.assigned_from)} → {formatDate(h.assigned_to)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={assignConflictConfirm}
        title="Move Buffaloes Between Batches?"
        message="One or more selected buffaloes are already assigned to another active batch. Moving them will close their previous active batch assignment cleanly while preserving historical milk production records."
        confirmLabel="Yes, Move to New Batch"
        onCancel={() => setAssignConflictConfirm(false)}
        onConfirm={executeBulkAssign}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove Buffalo from Batch?"
        message={`Remove ${removeTarget?.label} from ${selectedBatch?.name}? Historical milk records will remain intact.`}
        confirmLabel="Remove from Batch"
        onCancel={() => setRemoveTarget(null)}
        onConfirm={confirmRemoveMember}
      />

      <ConfirmDialog
        open={Boolean(batchDeleteTarget)}
        destructive={Boolean(batchDeleteTarget?.hardDelete)}
        title={batchDeleteTarget?.hardDelete ? 'Delete Batch?' : 'Archive Batch?'}
        message={
          batchDeleteTarget?.hardDelete
            ? `Delete "${batchDeleteTarget?.batch?.name}"? Existing milk collection history keeps its original batch name snapshot and is NEVER deleted.`
            : `Archive "${batchDeleteTarget?.batch?.name}" and end active assignments while keeping all records?`
        }
        confirmLabel={batchDeleteTarget?.hardDelete ? 'Delete Safely' : 'Archive Batch'}
        onCancel={() => setBatchDeleteTarget(null)}
        onConfirm={confirmBatchRemoval}
      />
    </div>
  );
}
