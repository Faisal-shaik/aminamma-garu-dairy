import { supabase, requireSupabase } from '../lib/supabase';
import { getTodayIST } from '../utils/istDate';

export async function getCategories(includeInactive = false) {
  if (!supabase) return [];
  let query = supabase.from('categories').select('*').order('display_order', { ascending: true });
  if (!includeInactive) {
    query = query.eq('is_active', true);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function saveCategory(category) {
  const sb = requireSupabase();
  const payload = {
    name: category.name,
    name_te: category.name_te || null,
    slug: category.slug,
    description: category.description || null,
    display_order: Number(category.display_order || 0),
    is_active: Boolean(category.is_active),
  };

  if (category.id) {
    const { data, error } = await sb
      .from('categories')
      .update(payload)
      .eq('id', category.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('categories').insert(payload).select().single();
  if (error) throw error;
  return data;
}

export async function deleteCategory(id) {
  const sb = requireSupabase();
  const { error } = await sb.from('categories').delete().eq('id', id);
  if (error) throw error;
}

export const PUBLIC_PRODUCT_COLUMNS = [
  'id',
  'category_id',
  'name',
  'name_te',
  'description',
  'description_te',
  'milk_type',
  'unit_type',
  'price_per_unit',
  'available_stock',
  'show_stock_to_customer',
  'quality_details',
  'quality_details_te',
  'image_url',
  'is_available',
  'is_subscription_eligible',
  'allow_custom_quantity',
  'min_quantity',
  'max_quantity',
  'display_order',
  'created_at',
];

export const AUTHENTICATED_PRODUCT_COLUMNS = [
  ...PUBLIC_PRODUCT_COLUMNS,
  'slug',
  'updated_at',
];

async function hasAuthenticatedSession() {
  if (!supabase?.auth?.getSession) return false;
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session?.user);
  } catch {
    return false;
  }
}

export async function getProducts({ onlyAvailable = false, includeAdminFields } = {}) {
  if (!supabase) return [];
  const useFullColumns =
    typeof includeAdminFields === 'boolean'
      ? includeAdminFields
      : await hasAuthenticatedSession();
  const columnList = (
    useFullColumns ? AUTHENTICATED_PRODUCT_COLUMNS : PUBLIC_PRODUCT_COLUMNS
  ).join(', ');

  let query = supabase
    .from('products')
    .select(`${columnList}, categories(id, name, name_te, slug)`)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (onlyAvailable) {
    query = query.eq('is_available', true);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function getProductById(id, { includeAdminFields } = {}) {
  if (!supabase) return null;
  const useFullColumns =
    typeof includeAdminFields === 'boolean'
      ? includeAdminFields
      : await hasAuthenticatedSession();
  const columnList = (
    useFullColumns ? AUTHENTICATED_PRODUCT_COLUMNS : PUBLIC_PRODUCT_COLUMNS
  ).join(', ');

  const { data, error } = await supabase
    .from('products')
    .select(`${columnList}, categories(id, name, name_te, slug)`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveProduct(product) {
  const sb = requireSupabase();
  const payload = {
    category_id: product.category_id,
    name: product.name,
    name_te: product.name_te || null,
    slug: product.slug,
    description: product.description || null,
    description_te: product.description_te || null,
    milk_type: product.milk_type,
    unit_type: product.unit_type,
    price_per_unit: Number(product.price_per_unit),
    available_stock: Number(product.available_stock || 0),
    show_stock_to_customer: Boolean(product.show_stock_to_customer),
    quality_details: product.quality_details || null,
    quality_details_te: product.quality_details_te || null,
    image_url: product.image_url || null,
    is_available: Boolean(product.is_available),
    is_subscription_eligible: Boolean(product.is_subscription_eligible),
    allow_custom_quantity: Boolean(product.allow_custom_quantity),
    min_quantity: Number(product.min_quantity || 0.25),
    max_quantity: Number(product.max_quantity || 20),
    display_order: Number(product.display_order || 0),
  };

  if (product.id) {
    const { data, error } = await sb
      .from('products')
      .update(payload)
      .eq('id', product.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('products').insert(payload).select().single();
  if (error) throw error;
  return data;
}

export async function deleteProduct(id) {
  const sb = requireSupabase();
  const { error } = await sb.from('products').delete().eq('id', id);
  if (error) throw error;
}

const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function uploadDairyImage(file, folder = 'products') {
  if (!file) throw new Error('No image file selected.');
  if (file.type && !ALLOWED_IMAGE_MIME_TYPES.includes(file.type)) {
    throw new Error('Only JPG, PNG, and WebP images are allowed.');
  }
  if (Number(file.size || 0) > MAX_IMAGE_BYTES) {
    throw new Error('Image size must be 5 MB or smaller.');
  }
  const sb = requireSupabase();
  const rawExt = (file.name || 'jpg').split('.').pop()?.toLowerCase() || 'jpg';
  const ext = ['jpg', 'jpeg', 'png', 'webp'].includes(rawExt) ? rawExt : 'jpg';
  const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error: uploadError } = await sb.storage
    .from('dairy-media')
    .upload(fileName, file, { cacheControl: '3600', upsert: false, contentType: file.type || undefined });
  if (uploadError) throw uploadError;

  const { data } = sb.storage.from('dairy-media').getPublicUrl(fileName);
  return data.publicUrl;
}

export async function getPromotions(onlyActive = false) {
  if (!supabase) return [];
  let query = supabase.from('promotions').select('*').order('created_at', { ascending: false });
  if (onlyActive) {
    const today = getTodayIST();
    query = query
      .eq('is_active', true)
      .lte('start_date', today)
      .or(`end_date.is.null,end_date.gte.${today}`);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function savePromotion(promo) {
  const sb = requireSupabase();
  const payload = {
    title: promo.title,
    title_te: promo.title_te || null,
    description: promo.description || null,
    description_te: promo.description_te || null,
    promo_code: promo.promo_code || null,
    discount_type: promo.discount_type || 'info',
    discount_value: Number(promo.discount_value || 0),
    banner_image_url: promo.banner_image_url || null,
    start_date: promo.start_date,
    end_date: promo.end_date || null,
    is_active: Boolean(promo.is_active),
  };

  if (promo.id) {
    const { data, error } = await sb.from('promotions').update(payload).eq('id', promo.id).select().single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await sb.from('promotions').insert(payload).select().single();
  if (error) throw error;
  return data;
}

export async function deletePromotion(id) {
  const sb = requireSupabase();
  const { error } = await sb.from('promotions').delete().eq('id', id);
  if (error) throw error;
}
