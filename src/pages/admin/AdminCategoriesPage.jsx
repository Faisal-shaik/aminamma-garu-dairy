import { useEffect, useState } from 'react';
import { FolderTree, Edit2, Trash2 } from 'lucide-react';
import { getCategories, saveCategory, deleteCategory } from '../../services/catalogService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { slugify, formatDbError } from '../../utils/formatters';

export function AdminCategoriesPage() {
  const { toast } = useToast();
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState({
    id: null,
    name: '',
    name_te: '',
    slug: '',
    description: '',
    display_order: 0,
    is_active: true,
  });

  const load = async () => {
    setLoading(true);
    try {
      setCategories(await getCategories(true));
    } catch (err) {
      toast.error(formatDbError(err, 'Could not load categories.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const resolvedSlug =
        (form.slug || '').trim() || slugify(form.name) || `category-${Date.now().toString(36)}`;
      await saveCategory({
        ...form,
        slug: resolvedSlug,
      });
      toast.success(form.id ? 'Category updated' : 'Category created');
      setForm({ id: null, name: '', name_te: '', slug: '', description: '', display_order: 0, is_active: true });
      load();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not save category.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteCategory(deleteTarget.id);
      toast.success('Category deleted');
      setDeleteTarget(null);
      load();
    } catch (err) {
      toast.error(formatDbError(err, 'Could not delete category'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Product Categories</h1>

      <form onSubmit={handleSave} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6 space-y-4">
        <h2 className="font-display text-lg font-bold text-[#143D18]">
          {form.id ? 'Edit Category' : 'Add New Category'}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="Category Name (EN)"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="Category Name (TE)"
            value={form.name_te}
            onChange={(e) => setForm((f) => ({ ...f, name_te: e.target.value }))}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <input
            type="number"
            placeholder="Display Order"
            value={form.display_order}
            onChange={(e) => setForm((f) => ({ ...f, display_order: e.target.value }))}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-xs font-semibold px-2">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
            />
            Active
          </label>
        </div>
        <input
          type="text"
          placeholder="Description"
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
        />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#1B5E20] px-5 py-2 text-sm font-bold text-white disabled:opacity-55 cursor-pointer"
          >
            {saving ? 'Saving...' : form.id ? 'Update' : 'Add Category'}
          </button>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm({ id: null, name: '', name_te: '', slug: '', description: '', display_order: 0, is_active: true })}
              className="rounded-xl border px-4 py-2 text-sm"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-4 sm:p-6">
        {loading ? (
          <LoadingSpinner />
        ) : categories.length === 0 ? (
          <EmptyState icon={FolderTree} title="No categories" />
        ) : (
          <div className="divide-y divide-gray-100">
            {categories.map((c) => (
              <div key={c.id} className="py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-[#143D18] break-words">
                    {c.name} {c.name_te ? `(${c.name_te})` : ''}
                  </p>
                  <p className="text-xs text-[#5A645A] break-words">{c.description}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setForm({
                        id: c.id,
                        name: c.name || '',
                        name_te: c.name_te || '',
                        slug: c.slug || '',
                        description: c.description || '',
                        display_order: c.display_order ?? 0,
                        is_active: c.is_active !== false,
                      })
                    }
                    aria-label={`Edit category ${c.name}`}
                    className="p-2 rounded-lg text-[#1B5E20] hover:bg-[#E6F3E6] cursor-pointer"
                  >
                    <Edit2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(c)}
                    aria-label={`Delete category ${c.name}`}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                    title="Delete Category"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Category?"
        message={`Delete category "${deleteTarget?.name || ''}"? Categories with existing products cannot be deleted.`}
        confirmLabel="Delete Category"
        variant="danger"
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
