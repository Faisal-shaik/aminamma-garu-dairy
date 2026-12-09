import { useEffect, useState, useMemo } from 'react';
import { Search, Droplets } from 'lucide-react';
import { getCategories, getProducts } from '../../services/catalogService';
import { ProductCard } from '../../components/products/ProductCard';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { useLanguage } from '../../context/LanguageContext';

export function ProductsPage() {
  const { language, t } = useLanguage();
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedMilkType, setSelectedMilkType] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([getCategories(), getProducts()])
      .then(([cats, prods]) => {
        setCategories(cats);
        setProducts(prods);
      })
      .catch((err) => console.error('Products load error:', err))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      if (selectedCategory !== 'all' && p.category_id !== selectedCategory) return false;
      if (selectedMilkType !== 'all' && p.milk_type !== selectedMilkType) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const nameMatch = p.name?.toLowerCase().includes(q) || p.name_te?.toLowerCase().includes(q);
        const descMatch = p.description?.toLowerCase().includes(q);
        if (!nameMatch && !descMatch) return false;
      }
      return true;
    });
  }, [products, selectedCategory, selectedMilkType, search]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">{t('home.ourProducts')}</h1>
          <p className="text-sm text-[#5A645A] mt-1">{t('home.ourProductsSub')}</p>
        </div>
        <div className="relative w-full md:w-72">
          <Search className="h-4 w-4 text-[#5A645A] absolute left-3.5 top-3.5 sm:top-3" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            aria-label={t('common.search')}
            className="w-full rounded-2xl border border-[#1B5E20]/15 bg-white pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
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
              ? 'bg-[#1B5E20] text-white shadow-xs'
              : 'bg-white text-[#143D18] border border-[#1B5E20]/15 hover:bg-[#E6F3E6]'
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
                ? 'bg-[#1B5E20] text-white shadow-xs'
                : 'bg-white text-[#143D18] border border-[#1B5E20]/15 hover:bg-[#E6F3E6]'
            }`}
          >
            {language === 'te' && cat.name_te ? cat.name_te : cat.name}
          </button>
        ))}

        <select
          value={selectedMilkType}
          onChange={(e) => setSelectedMilkType(e.target.value)}
          aria-label="Filter by milk type"
          className="w-full sm:w-auto sm:ml-auto rounded-xl border border-[#1B5E20]/15 bg-white px-3.5 min-h-10 py-2 text-sm sm:text-xs font-semibold text-[#143D18]"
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
          description="Try clearing your filters or check back after the next milking batch is added."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </div>
  );
}
