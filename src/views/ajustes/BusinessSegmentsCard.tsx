import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { BusinessSegment } from '../../shared/types';
import { FormularioSegmentos } from './FormularioSegmentos';

interface BusinessSegmentsCardProps {
  companyId: string;
  isReadOnly?: boolean;
}

export function useSegmentosNegocio({ companyId, isReadOnly = false }: BusinessSegmentsCardProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);

  const { data: segments = [], isLoading, isError, error } = useQuery({
    queryKey: ['business-segments', companyId],
    queryFn: () => apiClient.listBusinessSegments(companyId),
    enabled: Boolean(companyId)
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['business-segments', companyId] });
    void queryClient.invalidateQueries({ queryKey: ['reports-by-segment', companyId] });
  };

  const resetForm = () => {
    setEditingId(null);
    setCode('');
    setName('');
    setIsActive(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      if (isReadOnly) throw new Error('Modo solo lectura: no es posible guardar segmentos.');
      if (editingId) {
        return apiClient.updateBusinessSegment(editingId, { companyId, code, name, isActive });
      }
      return apiClient.createBusinessSegment({ companyId, code, name, isActive });
    },
    onSuccess: (saved) => {
      toast.success(`Segmento ${saved.code} ${editingId ? 'actualizado' : 'creado'}`);
      resetForm();
      invalidate();
    },
    onError: (err: unknown) => toast.error('No se pudo guardar el segmento', toFriendlyErrorMessage(err, 'Intenta de nuevo en unos momentos.'))
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      if (isReadOnly) throw new Error('Modo solo lectura: no es posible eliminar segmentos.');
      const result = await apiClient.deleteBusinessSegment(id, companyId);
      if (result?.deleted !== true) throw new Error('No se confirmó la eliminación del segmento.');
      return result;
    },
    onSuccess: () => {
      toast.success('Segmento de negocio eliminado');
      setConfirmDeleteId(null);
      if (editingId) resetForm();
      invalidate();
    },
    onError: (err: unknown) => toast.error('No se pudo eliminar el segmento', toFriendlyErrorMessage(err, 'Intenta de nuevo en unos momentos.'))
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isReadOnly || !code.trim() || !name.trim()) return;
    saveMutation.mutate();
  };

  const startEdit = (seg: BusinessSegment) => {
    setEditingId(seg.id);
    setCode(seg.code);
    setName(seg.name);
    setIsActive(seg.isActive);
  };

  return {
    isReadOnly, editingId, confirmDeleteId, setConfirmDeleteId, code, setCode, name, setName,
    isActive, setIsActive, segments, isLoading, isError, error, resetForm, saveMutation,
    deleteMutation, handleSubmit, startEdit
  };
}

export function BusinessSegmentsCard(props: BusinessSegmentsCardProps) {
  const estado = useSegmentosNegocio(props);
  return <FormularioSegmentos {...estado} />;
}
