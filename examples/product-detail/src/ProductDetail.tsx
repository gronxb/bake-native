import { Pressable, Text, View } from '@bake-native/react';
import { useEffect, useState } from 'react';
import { Gallery } from './Gallery';

type Preview = { id: string; title: string; imageUrl: string };
type Product = { title: string; price: number; description: string; images: string[] };

export function ProductDetail({ id, title, imageUrl }: Preview) {
  const [product, setProduct] = useState<Product | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (!/^\d+$/.test(id)) throw new Error('Invalid product ID');
      const response = await fetch(`https://dummyjson.com/products/${id}`, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: Product = await response.json();
      if (!controller.signal.aborted) setProduct(data);
    }
    load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [id, attempt]);

  return (
    <View accessibilityRole="main" className="product">
      <Text className="label">SHOP / PRODUCT {id}</Text>
      <Gallery preview={imageUrl} images={product?.images} />
      <Text className="title" accessibilityRole="heading">
        {product?.title ?? title}
      </Text>
      {product ? (
        <>
          <Text className="price">{`$${product.price.toFixed(2)}`}</Text>
          <Text className="description">{product.description}</Text>
        </>
      ) : failed ? (
        <>
          <Text>Could not load product details.</Text>
          <Pressable
            className="control"
            onPress={() => {
              setFailed(false);
              setAttempt(attempt + 1);
            }}
          >
            Try again
          </Pressable>
        </>
      ) : (
        <View className="skeleton">
          <View className="bar amount" />
          <View className="bar" />
          <View className="bar short" />
          <Text className="description">Loading details…</Text>
        </View>
      )}
    </View>
  );
}
