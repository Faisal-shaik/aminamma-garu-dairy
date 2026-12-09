import { useState, useMemo } from 'react';
import { Search, Droplets } from 'lucide-react';
import { ProductCard } from '../../components/products/ProductCard';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { useLanguage } from '../../context/LanguageContext';
import { useLiveSync } from '../../context/LiveSyncContext';

export function ProductsPage() {
  const { language, t } = useLanguage();
  const {
    categories,
    products,
    catalogLoading: loading,
    refreshStorefrontData,
  } = useLiveSync();
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedMilkType, setSelectedMilkType] = useState('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    return products.filter((p) => {
      if (selectedCategory !== 'all' && p.category_id !== selectedCategory) return false;
      if (selectedMilkType !== 'all' && p.milk_type !== selectedMilkType) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const nameMatch = p.name?.toLowerCase().includes(q) || p.name_te?.toLowerCase().includes(q);
        const descMatch = p.description?.toLowerCase().includes(q);
        if (!nameMatch && !descMatch) return false;
      }
      return true;
    });
  }, [products, selectedCategory, selectedMilkType, search]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#B8754B] mb-1">
            Aminamma Gari Dairy
          </p>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#102B24]">{t('home.ourProducts')}</h1>
          <p className="text-sm text-[#4A554E] mt-1">{t('home.ourProductsSub')}</p>
        </div>
        <div className="relative w-full md:w-72">
          <Search className="h-4 w-4 text-[#4A554E] absolute left-3.5 top-3.5 sm:top-3" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            aria-label={t('common.search')}
            className="w-full rounded-2xl border border-[#173D32]/15 bg-white pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
          />
        </div>
      </div>

      {/* Category & Milk Type Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSelectedCategory('all')}
          className={`rounded-full px-4 min-h-9 py-1.5 text-xs font-bold transition cursor-pointer ${
            selectedCategory === 'all'
              ? 'bg-[#173D32] text-white shadow-xs'
              : 'bg-white text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/55'
          }`}
        >
          All Categories
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setSelectedCategory(cat.id)}
            className={`rounded-full px-4 min-h-9 py-1.5 text-xs font-bold transition cursor-pointer ${
              selectedCategory === cat.id
                ? 'bg-[#173D32] text-white shadow-xs'
                : 'bg-white text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/55'
            }`}
          >
            {language === 'te' && cat.name_te ? cat.name_te : cat.name}
          </button>
        ))}

        <select
          value={selectedMilkType}
          onChange={(e) => setSelectedMilkType(e.target.value)}
          aria-label="Filter by milk type"
          className="w-full sm:w-auto sm:ml-auto rounded-xl border border-[#173D32]/15 bg-white px-3.5 min-h-10 py-2 text-sm sm:text-xs font-semibold text-[#102B24]"
        >
          <option value="all">All Milk Types</option>
          <option value="buffalo">{t('product.buffalo')}</option>
          <option value="cow">{t('product.cow')}</option>
          <option value="other">{t('product.other')}</option>
        </select>
      </div>

      {loading ? (
        <LoadingSpinner label="Loading dairy products..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Droplets}
          title="No matching dairy products"
          description="Try clearing your filters or refresh the live catalog."
          action={
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedMilkType('all');
                setSearch('');
                refreshStorefrontData({ force: true });
              }}
              className="rounded-xl bg-[#173D32] px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
              Reset & Refresh Catalog
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {filtered.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </div>
  );
}
