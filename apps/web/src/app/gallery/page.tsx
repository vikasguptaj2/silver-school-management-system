'use client';

import React, { useEffect, useState } from 'react';
import { Navbar } from '../../components/layouts/Navbar';
import { Footer } from '../../components/layouts/Footer';
import { Modal } from '../../components/ui/Modal';
import { api } from '../../lib/api';
import { ImageIcon } from 'lucide-react';

interface GalleryImageItem {
  title?: string;
  caption?: string;
  secureUrl?: string;
}

interface GalleryAlbumItem {
  id: string;
  title: string;
  description?: string;
  category?: string;
  coverImageUrl?: string;
  images?: GalleryImageItem[];
}

interface FlattenedGalleryItem {
  title: string;
  category: string;
  caption: string;
  imageUrl?: string;
}

export default function GalleryPage() {
  const [albums, setAlbums] = useState<GalleryAlbumItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [previewImage, setPreviewImage] = useState<FlattenedGalleryItem | null>(null);

  useEffect(() => {
    async function loadGallery() {
      try {
        const res = await api.gallery.getAlbums(true);
        if (res.data && res.data.length > 0) {
          setAlbums(res.data as GalleryAlbumItem[]);
        }
      } catch (err) {
        console.error('Failed to load gallery', err);
      } finally {
        setIsLoading(false);
      }
    }
    loadGallery();
  }, []);

  const categories = ['All', 'Academic', 'Sports', 'Cultural', 'Campus'];

  // Only photos uploaded and published by the administration
  const galleryItems: FlattenedGalleryItem[] = albums.flatMap((a) =>
    (a.images || [])
      .filter((img) => Boolean(img?.secureUrl || a.coverImageUrl))
      .map((img) => ({
        title: img.title || a.title,
        category: a.category || 'Campus',
        caption: img.caption || a.description || '',
        imageUrl: img.secureUrl || a.coverImageUrl,
      }))
  );

  const filteredItems =
    selectedCategory === 'All'
      ? galleryItems
      : galleryItems.filter((item) => item.category?.toLowerCase() === selectedCategory.toLowerCase());

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1 py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-10 space-y-3">
            <span className="text-[11px] font-black uppercase tracking-widest text-indigo-900 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-100">
              Campus Photo Gallery
            </span>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
              Life at Samudri Devi Inter College
            </h1>
            <p className="text-slate-600 text-sm max-w-xl mx-auto">
              Glimpses of academic milestones, science laboratory work, cultural celebrations, and sports activities in Usasa, Ballia.
            </p>
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center justify-center gap-2 mb-10 flex-wrap">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Gallery Grid or Empty State */}
          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="rounded-3xl border border-slate-200 bg-slate-100 h-64 animate-pulse"
                />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="text-center py-20 px-4 bg-white rounded-3xl border border-slate-200/80 shadow-xs max-w-xl mx-auto space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-700 mx-auto">
                <ImageIcon className="w-8 h-8 text-indigo-400" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-bold text-slate-800">No Gallery Photos Yet</h3>
                <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-md mx-auto">
                  {selectedCategory === 'All'
                    ? 'The gallery is currently empty. Photos uploaded and published by the administration will appear here.'
                    : `No photos have been uploaded under the "${selectedCategory}" category yet.`}
                </p>
              </div>
              {selectedCategory !== 'All' && (
                <button
                  onClick={() => setSelectedCategory('All')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
                >
                  View All Photos
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredItems.map((item, idx) => (
                <div
                  key={idx}
                  onClick={() => setPreviewImage(item)}
                  className="group relative rounded-3xl overflow-hidden border border-slate-200 bg-slate-900 shadow-sm hover:shadow-xl transition-all h-64 cursor-pointer"
                >
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 opacity-90 group-hover:opacity-100"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent flex flex-col justify-end p-5">
                    <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider">
                      {item.category}
                    </span>
                    <h3 className="font-bold text-sm text-white leading-snug">
                      {item.title}
                    </h3>
                    {item.caption && (
                      <p className="text-[11px] text-slate-300 line-clamp-1 mt-0.5">
                        {item.caption}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Image Preview Lightbox Modal */}
      {previewImage && (
        <Modal
          isOpen={Boolean(previewImage)}
          onClose={() => setPreviewImage(null)}
          title={previewImage.title}
          maxWidth="lg"
        >
          <div className="space-y-4">
            <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-16/10 flex items-center justify-center">
              {previewImage.imageUrl ? (
                <img
                  src={previewImage.imageUrl}
                  alt={previewImage.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-slate-500 text-xs">No image file selected</div>
              )}
            </div>
            <div className="p-3 bg-slate-50 rounded-xl text-xs space-y-1">
              <span className="font-bold text-indigo-900 uppercase text-[10px]">{previewImage.category}</span>
              <p className="text-slate-700 font-medium">{previewImage.caption}</p>
            </div>
          </div>
        </Modal>
      )}

      <Footer />
    </div>
  );
}
