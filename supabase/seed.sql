-- ============================================================================
-- SAMPLE DATA FOR DEVELOPMENT & TESTING ONLY
-- Aminamma Garu Dairy
-- Replace or delete sample products/rates with your actual dairy prices in Admin.
-- ============================================================================

DO $$
DECLARE
  v_buffalo_cat UUID;
  v_cow_cat UUID;
  v_other_cat UUID;
BEGIN
  SELECT id INTO v_buffalo_cat FROM public.categories WHERE slug = 'buffalo-milk' LIMIT 1;
  SELECT id INTO v_cow_cat FROM public.categories WHERE slug = 'cow-milk' LIMIT 1;
  SELECT id INTO v_other_cat FROM public.categories WHERE slug = 'other-dairy-products' LIMIT 1;

  INSERT INTO public.products (
    category_id, name, name_te, slug, description, description_te,
    milk_type, unit_type, price_per_unit, available_stock,
    show_stock_to_customer, quality_details, quality_details_te,
    image_url, is_available, is_subscription_eligible, display_order
  ) VALUES
  (
    v_buffalo_cat,
    'Fresh Farm Buffalo Milk (Sample)',
    'తాజా గేదె పాలు (నమూనా)',
    'fresh-buffalo-milk',
    'Rich and creamy fresh milk collected from our own farm buffaloes. Sample price — update actual rate in Admin.',
    'మా పొలంలోని గేదెల నుండి సేకరించిన స్వచ్ఛమైన తాజా పాలు.',
    'buffalo', 'litre', 80.00, 60.000,
    TRUE,
    'Collected fresh every morning and evening. Fat & SNF values recorded on collection.',
    'ప్రతి ఉదయం మరియు సాయంత్రం తాజాగా సేకరించబడుతుంది.',
    '/images/buffalo-milk.png', TRUE, TRUE, 1
  ),
  (
    v_cow_cat,
    'Fresh Farm Cow Milk (Sample)',
    'తాజా ఆవు పాలు (నమూనా)',
    'fresh-cow-milk',
    'Light, wholesome fresh cow milk delivered straight from our farm. Sample price — update actual rate in Admin.',
    'మా పొలం నుండి నేరుగా అందించే స్వచ్ఛమైన తాజా ఆవు పాలు.',
    'cow', 'litre', 60.00, 50.000,
    TRUE,
    'Collected fresh morning and evening in clean stainless steel vessels.',
    'శుభ్రమైన స్టెయిన్‌లెస్ స్టీల్ పాత్రలలో తాజాగా సేకరించబడుతుంది.',
    '/images/cow-milk.png', TRUE, TRUE, 2
  ),
  (
    v_other_cat,
    'Farm Fresh Curd (Sample)',
    'తాజా పెరుగు (నమూనా)',
    'farm-fresh-curd',
    'Thick set curd prepared from fresh farm milk. Sample price — update actual rate in Admin.',
    'తాజా పొలం పాలతో తయారు చేసిన గట్టి పెరుగు.',
    'other', 'kg', 110.00, 20.000,
    TRUE,
    'Prepared fresh daily in hygienic batches.',
    'రోజువారీగా పరిశుభ్రమైన పద్ధతిలో తయారు చేయబడుతుంది.',
    '/images/dairy-products.png', TRUE, FALSE, 3
  ),
  (
    v_other_cat,
    'Traditional Cultured Ghee (Sample)',
    'స్వచ్ఛమైన నెయ్యి (నమూనా)',
    'traditional-farm-ghee',
    'Aromatic farm ghee prepared in small batches. Sample price — update actual rate in Admin.',
    'చిన్న బ్యాచ్‌లలో తయారు చేసిన స్వచ్ఛమైన నెయ్యి.',
    'other', 'jar', 650.00, 15.000,
    TRUE,
    'Small-batch traditional preparation.',
    'సంప్రదాయ పద్ధతిలో తయారీ.',
    '/images/dairy-products.png', TRUE, FALSE, 4
  )
  ON CONFLICT (slug) DO NOTHING;
END $$;
