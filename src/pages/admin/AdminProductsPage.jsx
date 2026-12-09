import { useEffect, useState } from 'react';
import { Package, Plus, Edit2, Trash2, Upload } from 'lucide-react';
import {
  getCategories,
  getProducts,
  saveProduct,
  deleteProduct,
  uploadDairyImage,
} from '../../services/catalogService';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { formatCurrency, formatQuantity, slugify } from '../../utils/formatters';

const EMPTY_FORM = {
  id: null,
  category_id: '',
  name: '',
  name_te: '',
  slug: '',
  description: '',
  description_te: '',
  milk_type: 'buffalo',
  unit_type: 'litre',
  price_per_unit: '',
  available_stock: '0',
  show_stock_to_customer: true,
  quality_details: '',
  quality_details_te: '',
  image_url: '',
  is_available: true,
  is_subscription_eligible: true,
  allow_custom_quantity: true,
  min_quantity: '0.25',
  max_quantity: '20',
  display_order: '0',
};

export function AdminProductsPage() {
  const { toast } = useToast();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  const [deletingProduct, setDeletingProduct] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [prods, cats] = await Promise.all([getProducts(), getCategories(true)]);
      setProducts(prods);
      setCategories(cats);
      if (cats.length > 0 && !form.category_id) {
        setForm((f) => ({ ...f, category_id: cats[0].id }));
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadDairyImage(file, 'products');
      setForm((f) => ({ ...f, image_url: url }));
      toast.success('Image uploaded to Supabase Storage!');
    } catch (err) {
      toast.error(err.message || 'Image upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        slug: form.slug.trim() || `${slugify(form.name)}-${Date.now().toString().slice(-4)}`,
      };
      await saveProduct(payload);
      toast.success(form.id ? 'Product updated!' : 'Product added!');
      setShowForm(false);
      setForm({ ...EMPTY_FORM, category_id: categories[0]?.id || '' });
      loadData();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (p) => {
    setForm({
      id: p.id,
      category_id: p.category_id,
      name: p.name,
      name_te: p.name_te || '',
      slug: p.slug,
      description: p.description || '',
      description_te: p.description_te || '',
      milk_type: p.milk_type,
      unit_type: p.unit_type,
      price_per_unit: String(p.price_per_unit),
      available_stock: String(p.available_stock),
      show_stock_to_customer: p.show_stock_to_customer,
      quality_details: p.quality_details || '',
      quality_details_te: p.quality_details_te || '',
      image_url: p.image_url || '',
      is_available: p.is_available,
      is_subscription_eligible: p.is_subscription_eligible,
      allow_custom_quantity: p.allow_custom_quantity,
      min_quantity: String(p.min_quantity),
      max_quantity: String(p.max_quantity),
      display_order: String(p.display_order || 0),
    });
    setShowForm(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">Products & Pricing</h1>
          <p className="text-xs sm:text-sm text-[#5A645A]">
            Manage dynamic milk rates, stock availability, quality notes & product images.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm({ ...EMPTY_FORM, category_id: categories[0]?.id || '' });
            setShowForm((v) => !v);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B5E20] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#143D18] cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          {showForm ? 'Close Form' : 'Add Product'}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/15 p-6 space-y-4 shadow-sm"
        >
          <h2 className="font-display text-lg font-bold text-[#143D18]">
            {form.id ? 'Edit Product' : 'Add New Product'}
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Category *</label>
              <select
                required
                value={form.category_id}
                onChange={(e) => setForm((f) => ({ ...f, category_id: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Product Name (English) *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Product Name (Telugu)</label>
              <input
                type="text"
                value={form.name_te}
                onChange={(e) => setForm((f) => ({ ...f, name_te: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Milk Type</label>
              <select
                value={form.milk_type}
                onChange={(e) => setForm((f) => ({ ...f, milk_type: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                <option value="buffalo">Buffalo Milk</option>
                <option value="cow">Cow Milk</option>
                <option value="other">Other Dairy</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Unit Type</label>
              <select
                value={form.unit_type}
                onChange={(e) => setForm((f) => ({ ...f, unit_type: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              >
                <option value="litre">Litre</option>
                <option value="kg">Kg</option>
                <option value="pack">Pack</option>
                <option value="jar">Jar</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Price per Unit (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={form.price_per_unit}
                onChange={(e) => setForm((f) => ({ ...f, price_per_unit: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Available Stock</label>
              <input
                type="number"
                step="0.25"
                min="0"
                value={form.available_stock}
                onChange={(e) => setForm((f) => ({ ...f, available_stock: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Min Order Qty</label>
              <input
                type="number"
                step="0.25"
                min="0.01"
                value={form.min_quantity}
                onChange={(e) => setForm((f) => ({ ...f, min_quantity: e.target.value }))}
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Product Image Upload</label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1B5E20]/25 bg-white px-3 py-2 text-xs font-bold text-[#143D18] cursor-pointer shrink-0">
                  <Upload className="h-3.5 w-3.5" />
                  {uploading ? 'Uploading...' : 'Upload Image'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </label>
                <input
                  type="text"
                  value={form.image_url}
                  onChange={(e) => setForm((f) => ({ ...f, image_url: e.target.value }))}
                  placeholder="or paste image URL"
                  className="w-full min-w-0 sm:flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <textarea
              rows={2}
              placeholder="Description (English)"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm"
            />
            <textarea
              rows={2}
              placeholder="Quality details (English)"
              value={form.quality_details}
              onChange={(e) => setForm((f) => ({ ...f, quality_details: e.target.value }))}
              className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap gap-5 text-xs font-semibold text-[#143D18]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_available}
                onChange={(e) => setForm((f) => ({ ...f, is_available: e.target.checked }))}
              />
              Available for Sale
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.show_stock_to_customer}
                onChange={(e) => setForm((f) => ({ ...f, show_stock_to_customer: e.target.checked }))}
              />
              Show Stock to Customers
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_subscription_eligible}
                onChange={(e) => setForm((f) => ({ ...f, is_subscription_eligible: e.target.checked }))}
              />
              Eligible for Subscription
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.allow_custom_quantity}
                onChange={(e) => setForm((f) => ({ ...f, allow_custom_quantity: e.target.checked }))}
              />
              Allow Custom Quantity
            </label>
          </div>

          <button
            type="submit"
            disabled={saving || uploading}
            className="rounded-xl bg-[#1B5E20] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#143D18] disabled:opacity-55 cursor-pointer"
          >
            {saving ? 'Saving...' : form.id ? 'Update Product' : 'Create Product'}
          </button>
        </form>
      )}

      {loading ? (
        <LoadingSpinner />
      ) : products.length === 0 ? (
        <EmptyState icon={Package} title="No products yet" description="Add Buffalo Milk, Cow Milk, or Dairy Products above." />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {products.map((p) => (
            <div key={p.id} className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 overflow-hidden flex flex-col">
              <img
                src={p.image_url || '/images/buffalo-milk.png'}
                alt={p.name}
                className="h-44 w-full object-cover"
              />
              <div className="p-5 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex justify-between items-start gap-2">
                    <h3 className="font-display font-bold text-[#143D18] min-w-0 break-words">{p.name}</h3>
                    <span className="font-bold text-[#1B5E20] shrink-0 whitespace-nowrap">{formatCurrency(p.price_per_unit)}/{p.unit_type}</span>
                  </div>
                  <p className="text-xs text-[#5A645A] mt-1">
                    {p.categories?.name} · Stock: {formatQuantity(p.available_stock, p.unit_type)}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-gray-100">
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      p.is_available ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {p.is_available ? 'Active' : 'Disabled'}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(p)}
                      className="p-2 rounded-xl text-[#1B5E20] hover:bg-[#E6F3E6] cursor-pointer"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteId(p.id)}
                      className="p-2 rounded-xl text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete Product"
        message="Are you sure you want to delete this product? Products linked to existing orders cannot be deleted (disable availability instead)."
        loading={deletingProduct}
        onCancel={() => setDeleteId(null)}
        onConfirm={async () => {
          setDeletingProduct(true);
          try {
            await deleteProduct(deleteId);
            toast.success('Product deleted');
            setDeleteId(null);
            loadData();
          } catch (err) {
            toast.error(err.message || 'Cannot delete product referenced by existing orders.');
            setDeleteId(null);
          } finally {
            setDeletingProduct(false);
          }
        }}
      />
    </div>
  );
}
