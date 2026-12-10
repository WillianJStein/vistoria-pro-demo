export type Status = 'Bom' | 'Regular' | 'Ruim' | 'N/A';
export type ConservationState = 'Novo' | 'Ótimo' | 'Bom' | 'Regular' | 'Ruim';
export type InspectionType = 'entrada' | 'saida';

export type PhotoUploadStatus = 'PENDING' | 'UPLOADING' | 'COMPLETED' | 'FAILED';
export type PhotoAnalysisStatus = 'nao_analisada' | 'analisando' | 'analisada' | 'falha';

export interface InspectionPhoto {
  id: string;
  url: string; // Para display: blob/data URL local, presigned GET ou base64 legado
  description?: string;
  isUploaded?: boolean; // Flag para saber se já foi enviado ao storage
  view_key?: 'frontal' | 'lateral_esq' | 'lateral_dir' | 'superior' | 'inferior' | 'geral' | 'detalhe' | string;
  
  // Storage Cloud Metadata
  storage_key?: string | null;
  mime_type?: string | null;
  file_size?: number | null;
  width?: number | null;
  height?: number | null;
  upload_status?: PhotoUploadStatus;
  draft_inspection_id?: string;
  image_processing_version?: string | null;
  content_hash?: string | null;
  analysis_status?: PhotoAnalysisStatus;
  _wasAnalysed?: boolean;
  
  // Local file for offline / retry
  localFile?: File | Blob;
}

export interface InspectionItem {
  id: string;
  name: string;
  status: Status | null;
  description: string;
  photos: InspectionPhoto[];
  
  // Status da análise pericial (persistido/derivado)
  analysis_status?: PhotoAnalysisStatus;
  aiSuggestedStatus?: Status | null;
  aiSuggestedDescription?: string | null;

  // Para Vistoria de Saída
  entryStatus?: Status | null;
  entryDescription?: string | null;
  statusChanged?: boolean;
  linkedEntryItem?: string | null;
  aiEvidenceInsufficient?: boolean;
  deltaSummary?: 'agravamento' | 'novo' | 'preexistente_sem_alteracao' | 'sem_alteracao_relevante' | 'indeterminado' | null;
}

export interface FurnitureItem {
  id: string;
  description: string;
  quantity: string;
  status: Status;
  observations: string;
}

export interface GeneralCommentTopic {
  id: string;
  title: string;
  points: string[];
}

export interface Witness {
  id: string;
  name: string;
  cpf: string;
  rg: string;
}

export interface Section {
  id: string;
  name: string;
  items: InspectionItem[];
}

export interface InspectionReport {
  id: string;
  backendId?: string;
  type: InspectionType;
  linkedEntryInspectionId?: string; // ID da vistoria de entrada (se esta for de saída)
  
  companyName: string;
  
  // Endereço Detalhado
  propertyZip: string;
  propertyAddress: string;
  propertyNumber: string;
  propertyComplement: string;
  propertyNeighborhood: string;
  propertyCity: string;
  propertyState: string;
  
  developmentName?: string;
  developmentInfo?: string;
  inspectorName: string;
  clientName: string;
  landlordName: string;
  tenantName: string;
  date: string;
  overallConservationState: ConservationState;
  companyLogo?: string; // URL do R2 ou base64 temporário
  contestationDays: number;
  
  generalComments: GeneralCommentTopic[];
  furnitureInventory: FurnitureItem[];
  witnesses: Witness[];
  sections: Section[];

  // Metadados SaaS
  inspectionCode?: string;
  status?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface InspectionListItem {
  id: string;
  inspection_code?: string;
  inspection_number?: number;
  type: InspectionType;
  status: string;
  company_name?: string;
  property_address?: string;
  property_number?: string;
  property_complement?: string;
  property_neighborhood?: string;
  property_city?: string;
  property_state?: string;
  client_name?: string;
  tenant_name?: string;
  landlord_name?: string;
  inspector_name?: string;
  date?: string;
  overall_conservation_state?: string;
  created_at?: string;
  updated_at?: string;
  section_count?: number;
}
