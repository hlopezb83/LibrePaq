import { createColumnHelper, tableFeatures } from '@tanstack/react-table';
import type { CfdiDocument } from '../../shared/types';

export const cfdiTableFeatures = tableFeatures({});
export const columnHelper = createColumnHelper<typeof cfdiTableFeatures, CfdiDocument>();
