import { requireAdminApi } from '@/lib/auth';
import { NextResponse } from 'next/server';
import { countGalleryImageReferences, getGalleryItem, saveGalleryItem, deleteGalleryItem } from '@/lib/repositories';
import { removeGalleryUpload, saveGalleryImage } from '@/lib/gallery-storage';

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const unauthorized = await requireAdminApi('gallery');
  if (unauthorized) return unauthorized;
  try {
    const { id } = await params;
    if (request.headers.get('content-type')?.includes('application/json')) {
      const data = await request.json();
      const current = await getGalleryItem(id);
      if (!current) return NextResponse.json({ error: 'Gallery image not found.' }, { status: 404 });
      const item = await saveGalleryItem({ id, image: data.image || current.image, category: data.category || current.category });
      if (item.image !== current.image) {
        if (!(await countGalleryImageReferences(current.image))) await removeGalleryUpload(current.image);
      }
      return NextResponse.json(item);
    }
    const form = await request.formData();
    const file = form.get('imageFile');
    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image to replace the current one.' }, { status: 400 });
    const current = await getGalleryItem(id);
    if (!current) return NextResponse.json({ error: 'Gallery image not found.' }, { status: 404 });
    const image = await saveGalleryImage(file);
    try {
      const item = await saveGalleryItem({ id, image, category: String(form.get('category') || current.category) });
      if (!(await countGalleryImageReferences(current.image))) await removeGalleryUpload(current.image);
      return NextResponse.json(item);
    } catch (error) {
      await removeGalleryUpload(image);
      throw error;
    }
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Unable to replace gallery image.' }, { status: 400 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const unauthorized = await requireAdminApi('gallery');
  if (unauthorized) return unauthorized;
  try {
    const { id } = await params;
    const current = await getGalleryItem(id);
    await deleteGalleryItem(id);
    if (current) {
      if (!(await countGalleryImageReferences(current.image))) await removeGalleryUpload(current.image);
    }
    return NextResponse.json({ success: true, message: 'Gallery item deleted' });
  } catch (error: any) {
    console.error('Error deleting gallery item:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
