'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PortalLayout } from '../../../components/layouts/PortalLayout';
import { AdminWorkspaceTabs } from '../../../components/admin/AdminWorkspaceTabs';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { Input } from '../../../components/ui/Input';
import { api } from '../../../lib/api';
import {
  ImageIcon,
  Plus,
  UploadCloud,
  Trash2,
  Eye,
  FolderPlus,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Layers,
  Image as LucideImage,
  RefreshCw,
} from 'lucide-react';

interface GalleryImageItem {
  id: string;
  albumId: string;
  title: string;
  caption?: string;
  publicId: string;
  secureUrl: string;
  format?: string;
  width?: number;
  height?: number;
  isFeatured?: boolean;
  createdAt: string;
  albumTitle?: string;
  albumCategory?: string;
}

interface GalleryAlbumItem {
  id: string;
  title: string;
  description?: string;
  category: string;
  coverImageUrl?: string;
  isPublished: boolean;
  createdAt: string;
  images?: GalleryImageItem[];
}

const CATEGORIES = ['All', 'Campus', 'Academic', 'Sports', 'Cultural'];

export default function AdminGalleryPage() {
  const [albums, setAlbums] = useState<GalleryAlbumItem[]>([]);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modals state
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isCreateAlbumModalOpen, setIsCreateAlbumModalOpen] = useState(false);
  const [previewImage, setPreviewImage] = useState<GalleryImageItem | null>(null);

  // Upload Form State
  const [targetAlbumId, setTargetAlbumId] = useState('');
  const [photoTitle, setPhotoTitle] = useState('');
  const [photoCaption, setPhotoCaption] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoPublicId, setPhotoPublicId] = useState('');
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [isSubmittingPhoto, setIsSubmittingPhoto] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Create Album Form State
  const [albumTitle, setAlbumTitle] = useState('');
  const [albumCategory, setAlbumCategory] = useState('Campus');
  const [albumDescription, setAlbumDescription] = useState('');
  const [albumCoverUrl, setAlbumCoverUrl] = useState('');
  const [albumIsPublished, setAlbumIsPublished] = useState(true);
  const [isSubmittingAlbum, setIsSubmittingAlbum] = useState(false);
  const [albumError, setAlbumError] = useState<string | null>(null);

  // Delete Action States
  const [deletingImageId, setDeletingImageId] = useState<string | null>(null);
  const [deletingAlbumId, setDeletingAlbumId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const loadGalleryData = useCallback(async () => {
    try {
      setIsRefreshing(true);
      const res = await api.gallery.getAlbums(false);
      if (res.data) {
        setAlbums(res.data);
        const firstAlbumId = res.data[0]?.id;
        if (firstAlbumId) {
          setTargetAlbumId((prev) => prev || firstAlbumId);
        }
      }
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message?: string };
      if (apiErr?.status !== 401 && apiErr?.status !== 403) {
        console.warn('Failed to load gallery albums:', apiErr?.message);
      }
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadGalleryData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadGalleryData]);

  // Handle direct file upload to Cloudinary
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setUploadError('Please select a valid image file (JPEG, PNG, WebP).');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setUploadError('Image size exceeds 10MB limit.');
      return;
    }

    setUploadError(null);
    setIsUploadingFile(true);
    setPhotoUrl('');
    setPhotoPublicId('');

    try {
      // 1. Get purpose-scoped signed upload parameters from SMS 2.0 Media Service
      const signRes = await api.media.signUpload({
        purpose: 'gallery_image',
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
        bytes: file.size,
      });
      if (!signRes.data) {
        throw new Error('Could not retrieve upload signature from server.');
      }
      const { assetId, signature, timestamp, apiKey, cloudName, folder, publicId, type, uploadType, formFields, uploadUrl } = signRes.data;

      // 2. Direct upload to Cloudinary matching signed parameters (fixed or dynamic mode)
      const formData = new FormData();
      formData.append('file', file);
      if (formFields && typeof formFields === 'object') {
        for (const [k, v] of Object.entries(formFields)) {
          formData.append(k, String(v));
        }
      } else {
        formData.append('api_key', apiKey);
        formData.append('timestamp', String(timestamp));
        formData.append('signature', signature);
        formData.append('folder', folder);
        formData.append('public_id', publicId);
        formData.append('type', type || uploadType);
      }

      const uploadRes = await fetch(
        uploadUrl || `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );

      const uploadData = await uploadRes.json();

      if (uploadData.secure_url && uploadData.public_id) {
        await api.media.finalize({
          assetId,
          publicId: uploadData.public_id,
          resourceType: 'image',
          format: uploadData.format || 'jpg',
          bytes: Number(uploadData.bytes || file.size),
          width: uploadData.width,
          height: uploadData.height,
          secureUrl: uploadData.secure_url,
          cloudinaryAssetId: uploadData.asset_id,
          providerVersion: uploadData.version,
        });
        setPhotoUrl(uploadData.secure_url);
        setPhotoPublicId(assetId);
        if (!photoTitle) {
          const cleanName = file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[-_]/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());
          setPhotoTitle(cleanName);
        }
      } else {
        const cloudError = uploadData.error?.message || 'Cloudinary upload failed';
        throw new Error(cloudError);
      }
    } catch (err: unknown) {
      // Clean reset on error: DO NOT fall back to Base64 data URI
      setPhotoUrl('');
      setPhotoPublicId('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      const rawError = err instanceof Error ? err.message : 'Photo upload failed. Please try again.';
      setUploadError(rawError);
    } finally {
      setIsUploadingFile(false);
    }
  };

  // Submit Photo to Album
  const handleSavePhoto = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetAlbumId) {
      setUploadError('Please select a target album.');
      return;
    }
    if (!photoUrl || !photoUrl.startsWith('http')) {
      setUploadError('Please upload a valid photo file before saving.');
      return;
    }
    if (!photoPublicId) {
      setUploadError('Photo upload is incomplete. Please select an image again.');
      return;
    }

    setIsSubmittingPhoto(true);
    setUploadError(null);

    try {
      await api.gallery.addImage({
        albumId: targetAlbumId,
        mediaAssetId: photoPublicId,
        title: photoTitle.trim() || 'Campus Photograph',
        caption: photoCaption.trim() || undefined,
        isFeatured: false,
      });

      setUploadSuccess('Photo successfully added to gallery!');
      setTimeout(() => {
        setIsUploadModalOpen(false);
        setUploadSuccess(null);
        setPhotoTitle('');
        setPhotoCaption('');
        setPhotoUrl('');
        setPhotoPublicId('');
        if (fileInputRef.current) {
          fileInputRef.current.value = '';
        }
      }, 1000);

      loadGalleryData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save image to album';
      const sanitized = msg.includes('varying(500)') || msg.includes('character varying')
        ? 'Photo upload failed. Invalid image URL length. Please try again.'
        : msg;
      setUploadError(sanitized);
    } finally {
      setIsSubmittingPhoto(false);
    }
  };

  // Submit New Album
  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!albumTitle.trim()) {
      setAlbumError('Album title is required.');
      return;
    }

    setIsSubmittingAlbum(true);
    setAlbumError(null);

    try {
      const res = await api.gallery.createAlbum({
        title: albumTitle,
        category: albumCategory,
        description: albumDescription,
        coverImageUrl: albumCoverUrl || undefined,
        isPublished: albumIsPublished,
      });

      setIsCreateAlbumModalOpen(false);
      setAlbumTitle('');
      setAlbumDescription('');
      setAlbumCoverUrl('');
      if (res.data?.id) {
        setTargetAlbumId(res.data.id);
        setSelectedAlbumId(res.data.id);
      }
      loadGalleryData();
    } catch (err: unknown) {
      setAlbumError(err instanceof Error ? err.message : 'Failed to create album');
    } finally {
      setIsSubmittingAlbum(false);
    }
  };

  // Delete Individual Image
  const handleDeleteImage = async (imageId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to remove this photo from the gallery?')) {
      return;
    }

    setDeletingImageId(imageId);
    setActionError(null);
    try {
      await api.gallery.deleteImage(imageId);
      // Remove from local state immediately
      setAlbums((prev) =>
        prev.map((album) => ({
          ...album,
          images: (album.images || []).filter((img) => img.id !== imageId),
        }))
      );
      if (previewImage?.id === imageId) {
        setPreviewImage(null);
      }
      setActionSuccess('Photo removed from gallery successfully.');
      setTimeout(() => setActionSuccess(null), 4000);
    } catch (err: unknown) {
      console.error('Failed to delete photo:', err);
      const rawMsg = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
      let cleanMsg = 'Unable to delete photo. Please try again or contact support.';
      if (rawMsg.includes('[object Object]')) {
        cleanMsg = 'Photo deletion failed due to a remote media storage error. Please retry.';
      } else if (rawMsg.includes('Cloudinary') || rawMsg.includes('asset')) {
        cleanMsg = `Photo deletion failed: ${rawMsg.replace(/Failed to delete Cloudinary asset:?/i, '').trim() || 'storage error'}`;
      } else if (rawMsg.includes('not found') || rawMsg.includes('Not found')) {
        cleanMsg = 'Photo record not found or already deleted.';
      } else if (rawMsg) {
        cleanMsg = rawMsg;
      }
      setActionError(cleanMsg);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setDeletingImageId(null);
    }
  };

  // Delete Album
  const handleDeleteAlbum = async (albumId: string, albumTitle: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (
      !confirm(
        `Are you sure you want to delete the album "${albumTitle}" and all its photos?`
      )
    ) {
      return;
    }

    setDeletingAlbumId(albumId);
    setActionError(null);
    try {
      await api.gallery.deleteAlbum(albumId);
      setAlbums((prev) => prev.filter((a) => a.id !== albumId));
      if (selectedAlbumId === albumId) {
        setSelectedAlbumId('all');
      }
      setActionSuccess('Album and all associated photos removed successfully.');
      setTimeout(() => setActionSuccess(null), 4000);
    } catch (err: unknown) {
      console.error('Failed to delete album:', err);
      const rawMsg = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
      let cleanMsg = 'Unable to delete album. Please try again or contact support.';
      if (rawMsg.includes('[object Object]')) {
        cleanMsg = 'Album deletion failed due to a remote media storage error. Please retry.';
      } else if (rawMsg.includes('Cloudinary') || rawMsg.includes('asset')) {
        cleanMsg = `Album deletion failed: ${rawMsg.replace(/Failed to delete Cloudinary asset:?/i, '').trim() || 'storage error'}`;
      } else if (rawMsg.includes('not found') || rawMsg.includes('Not found')) {
        cleanMsg = 'Album record not found or already deleted.';
      } else if (rawMsg) {
        cleanMsg = rawMsg;
      }
      setActionError(cleanMsg);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setDeletingAlbumId(null);
    }
  };

  // Flattened & Filtered Photos
  const allImages = albums.flatMap((album) =>
    (album.images || []).map((img) => ({
      ...img,
      albumTitle: album.title,
      albumCategory: album.category,
    }))
  );

  const filteredImages = allImages.filter((img) => {
    const matchesAlbum =
      selectedAlbumId === 'all' || img.albumId === selectedAlbumId;
    const matchesCategory =
      selectedCategory === 'All' ||
      img.albumCategory?.toLowerCase() === selectedCategory.toLowerCase();
    return matchesAlbum && matchesCategory;
  });

  const totalPhotosCount = allImages.length;
  const totalAlbumsCount = albums.length;

  return (
    <PortalLayout
      role="admin"
      title="Photo Gallery Management"
      subtitle="Upload campus event photographs, organize photo albums, and curate the public school gallery"
    >
      <AdminWorkspaceTabs group="website" />
      {/* Top Stat Ribbon & Action Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
            <ImageIcon className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900 tracking-tight flex items-center gap-2">
              School Photo Repository
              <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full">
                {totalPhotosCount} Photos in {totalAlbumsCount} Albums
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live synced with Cloudinary & Public Gallery page.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/gallery"
            target="_blank"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Public Gallery</span>
          </Link>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setAlbumError(null);
              setIsCreateAlbumModalOpen(true);
            }}
            className="gap-1.5 text-xs font-bold h-9"
          >
            <FolderPlus className="w-4 h-4 text-indigo-600" />
            <span>New Album</span>
          </Button>

          <Button
            type="button"
            onClick={() => {
              setUploadError(null);
              setUploadSuccess(null);
              setPhotoUrl('');
              setPhotoTitle('');
              setPhotoCaption('');
              if (albums.length > 0 && (!targetAlbumId || targetAlbumId === 'all')) {
                setTargetAlbumId(albums[0].id);
              }
              setIsUploadModalOpen(true);
            }}
            className="gap-1.5 text-xs font-bold h-9 bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs"
          >
            <UploadCloud className="w-4 h-4" />
            <span>Upload Photo</span>
          </Button>
        </div>
      </div>

      {/* Action Feedback Banners */}
      {actionError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-700 flex items-center justify-between gap-2 shadow-xs animate-in fade-in duration-200">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-rose-600 hover:text-rose-800 text-xs font-bold px-2 py-1 rounded-lg hover:bg-rose-100 transition-all"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-700 flex items-center justify-between gap-2 shadow-xs animate-in fade-in duration-200">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="text-emerald-600 hover:text-emerald-800 text-xs font-bold px-2 py-1 rounded-lg hover:bg-emerald-100 transition-all"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Album Selector Carousel / Tabs */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5" /> Albums & Collections
          </span>
          <div className="flex items-center gap-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                  selectedCategory === cat
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5 overflow-x-auto pb-1 no-scrollbar">
          <button
            type="button"
            onClick={() => setSelectedAlbumId('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 transition-all flex items-center gap-2 ${
              selectedAlbumId === 'all'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <span>All Albums</span>
            <span className="text-[10px] bg-slate-800 text-slate-300 px-1.5 py-0.5 rounded-md">
              {totalPhotosCount}
            </span>
          </button>

          {albums.map((album) => {
            const count = (album.images || []).length;
            const isSelected = selectedAlbumId === album.id;

            return (
              <div
                key={album.id}
                onClick={() => setSelectedAlbumId(album.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 transition-all flex items-center gap-2 cursor-pointer border ${
                  isSelected
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-950 shadow-2xs'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col text-left">
                  <span className="truncate max-w-[140px] leading-tight font-black">{album.title}</span>
                  <span className="text-[10px] text-slate-400 font-normal">
                    {album.category} • {count} photos
                  </span>
                </div>

                <button
                  type="button"
                  onClick={(e) => handleDeleteAlbum(album.id, album.title, e)}
                  disabled={deletingAlbumId === album.id}
                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors ml-1 cursor-pointer"
                  title="Delete Album"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Photos Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <span>Photos</span>
            <span className="text-xs text-slate-400 font-medium">
              (Showing {filteredImages.length} of {totalPhotosCount})
            </span>
          </h3>
          <button
            type="button"
            onClick={loadGalleryData}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 text-xs text-indigo-600 hover:text-indigo-800 font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {isLoading ? (
          <div className="py-20 text-center bg-white rounded-2xl border border-slate-200">
            <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
            <p className="text-xs font-semibold text-slate-500">Loading gallery photos...</p>
          </div>
        ) : filteredImages.length === 0 ? (
          <div className="py-16 text-center bg-white rounded-2xl border border-slate-200 space-y-3 p-6">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <LucideImage className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h4 className="font-bold text-sm text-slate-800">No photos in this selection</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {albums.length === 0
                  ? 'Get started by creating your first album and uploading photographs.'
                  : 'Upload photographs to this album to display them in the school gallery.'}
              </p>
            </div>
            <div className="pt-2">
              <Button
                type="button"
                onClick={() => {
                  if (albums.length === 0) {
                    setIsCreateAlbumModalOpen(true);
                  } else {
                    setIsUploadModalOpen(true);
                  }
                }}
                className="text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{albums.length === 0 ? 'Create First Album' : 'Upload Photos Now'}</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 sm:gap-4">
            {filteredImages.map((img) => {
              const isDeleting = deletingImageId === img.id;

              return (
                <div
                  key={img.id}
                  onClick={() => setPreviewImage(img)}
                  className="group relative bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs hover:shadow-md transition-all cursor-pointer flex flex-col"
                >
                  {/* Photo Thumbnail */}
                  <div className="relative aspect-4/3 w-full bg-slate-100 overflow-hidden">
                    <img
                      src={img.secureUrl}
                      alt={img.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      loading="lazy"
                    />

                    {/* Gradient Overlay & Actions */}
                    <div className="absolute inset-0 bg-linear-to-t from-slate-950/70 via-transparent to-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-between p-2">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={(e) => handleDeleteImage(img.id, e)}
                          disabled={isDeleting}
                          className="w-7 h-7 rounded-lg bg-rose-600/90 text-white flex items-center justify-center hover:bg-rose-700 transition-colors shadow-xs cursor-pointer"
                          title="Delete Photo"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between text-white text-[10px] font-medium">
                        <span className="flex items-center gap-1">
                          <Eye className="w-3 h-3" /> Preview
                        </span>
                        <span className="bg-black/50 px-1.5 py-0.5 rounded">
                          {img.albumCategory}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Metadata */}
                  <div className="p-2.5 flex-1 flex flex-col justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 truncate" title={img.title}>
                        {img.title}
                      </h4>
                      <p className="text-[10px] text-slate-400 truncate mt-0.5" title={img.albumTitle}>
                        📁 {img.albumTitle}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 1. UPLOAD PHOTO MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        title="Upload Photo to Gallery"
      >
        <form onSubmit={handleSavePhoto} className="space-y-4">
          {uploadError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          {uploadSuccess && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{uploadSuccess}</span>
            </div>
          )}

          {/* Album Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Target Album *
            </label>
            <select
              value={targetAlbumId}
              onChange={(e) => setTargetAlbumId(e.target.value)}
              className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white font-medium focus:ring-2 focus:ring-indigo-500/20"
              required
            >
              {albums.length === 0 ? (
                <option value="">No albums found. Please create an album first.</option>
              ) : (
                albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({a.category})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* File Picker / Dropzone */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Select Photo File *
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-4 text-center cursor-pointer transition-all ${
                photoUrl
                  ? 'border-emerald-300 bg-emerald-50/30'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileSelect}
                className="hidden"
              />

              {isUploadingFile ? (
                <div className="py-4 space-y-2">
                  <div className="w-6 h-6 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
                  <p className="text-xs font-bold text-indigo-600">Uploading image to cloud...</p>
                </div>
              ) : photoUrl ? (
                <div className="space-y-2">
                  <div className="w-24 h-24 mx-auto rounded-xl overflow-hidden shadow-xs border border-slate-200 bg-white">
                    <img
                      src={photoUrl}
                      alt="Preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <p className="text-xs font-bold text-emerald-700 flex items-center justify-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Photo Ready
                  </p>
                  <p className="text-[11px] text-slate-400">Click to replace photo</p>
                </div>
              ) : (
                <div className="py-4 space-y-1">
                  <UploadCloud className="w-8 h-8 text-indigo-600 mx-auto mb-1" />
                  <p className="text-xs font-bold text-slate-700">Click to choose image file</p>
                  <p className="text-[11px] text-slate-400">Supports JPG, PNG, WebP up to 10MB</p>
                </div>
              )}
            </div>
          </div>

          {/* Photo Title & Caption */}
          <Input
            label="Photo Title *"
            placeholder="e.g. Science Exhibition 2026"
            value={photoTitle}
            onChange={(e) => setPhotoTitle(e.target.value)}
            required
          />

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Caption / Short Note (Optional)
            </label>
            <textarea
              rows={2}
              value={photoCaption}
              onChange={(e) => setPhotoCaption(e.target.value)}
              placeholder="Describe the occasion, participants, or significance..."
              className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          {/* Action Buttons */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsUploadModalOpen(false)}
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!photoUrl || isUploadingFile || isSubmittingPhoto}
              isLoading={isSubmittingPhoto || isUploadingFile}
              className="text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Save Photo to Album
            </Button>
          </div>
        </form>
      </Modal>

      {/* ========================================================================= */}
      {/* 2. CREATE ALBUM MODAL */}
      {/* ========================================================================= */}
      <Modal
        isOpen={isCreateAlbumModalOpen}
        onClose={() => setIsCreateAlbumModalOpen(false)}
        title="Create New Photo Album"
      >
        <form onSubmit={handleCreateAlbum} className="space-y-4">
          {albumError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{albumError}</span>
            </div>
          )}

          <Input
            label="Album Title *"
            placeholder="e.g. Annual Sports Meet 2026"
            value={albumTitle}
            onChange={(e) => setAlbumTitle(e.target.value)}
            required
          />

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Category *
            </label>
            <select
              value={albumCategory}
              onChange={(e) => setAlbumCategory(e.target.value)}
              className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white font-medium focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="Campus">Campus & Infrastructure</option>
              <option value="Academic">Academic & Laboratory</option>
              <option value="Sports">Sports & Athletic Meets</option>
              <option value="Cultural">Cultural & National Festivals</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Description (Optional)
            </label>
            <textarea
              rows={2}
              value={albumDescription}
              onChange={(e) => setAlbumDescription(e.target.value)}
              placeholder="Overview of photos contained in this collection..."
              className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <Input
            label="Cover Image URL (Optional)"
            type="url"
            placeholder="https://res.cloudinary.com/... (first uploaded photo used if blank)"
            value={albumCoverUrl}
            onChange={(e) => setAlbumCoverUrl(e.target.value)}
          />

          <div className="flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="albumPublished"
              checked={albumIsPublished}
              onChange={(e) => setAlbumIsPublished(e.target.checked)}
              className="rounded text-indigo-600 focus:ring-indigo-500"
            />
            <label htmlFor="albumPublished" className="text-xs font-semibold text-slate-700">
              Publish Album to Public Website Photo Gallery
            </label>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsCreateAlbumModalOpen(false)}
              className="text-xs font-bold"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              isLoading={isSubmittingAlbum}
              className="text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs"
            >
              Create Album
            </Button>
          </div>
        </form>
      </Modal>

      {/* ========================================================================= */}
      {/* 3. FULL PHOTO PREVIEW MODAL */}
      {/* ========================================================================= */}
      {previewImage && (
        <Modal
          isOpen={!!previewImage}
          onClose={() => setPreviewImage(null)}
          title={previewImage.title}
        >
          <div className="space-y-4">
            <div className="w-full max-h-[65vh] rounded-xl overflow-hidden bg-slate-950 flex items-center justify-center">
              <img
                src={previewImage.secureUrl}
                alt={previewImage.title}
                className="max-h-[60vh] w-auto max-w-full object-contain"
              />
            </div>

            {previewImage.caption && (
              <p className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
                {previewImage.caption}
              </p>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-400">
              <span>Uploaded to album: <strong>{previewImage.albumTitle || 'Gallery'}</strong></span>
              <Button
                type="button"
                variant="outline"
                onClick={(e) => handleDeleteImage(previewImage.id, e)}
                className="text-xs font-bold text-rose-600 hover:bg-rose-50 border-rose-200 gap-1.5 h-8"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Photo</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </PortalLayout>
  );
}
