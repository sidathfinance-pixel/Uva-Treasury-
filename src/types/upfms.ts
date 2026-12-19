export type RoleSlug = 'super_admin' | 'financial_officer' | 'institution_user' | 'pending';

export interface AuthUser {
  id: number;
  uid: string | null;
  username?: string | null;
  email: string;
  fullName: string;
  designation: string;
  telephone: string;
  institutionId: number | null;
  requestedInstitutionId?: number | null;
  requestedRole?: string;
  registrationNote?: string;
  approvalStatus?: string;
  hasPassword?: boolean;
  primaryRole: RoleSlug;
  customPermissions: string[];
  isActive: boolean;
  preferredLanguage: 'si' | 'ta' | 'en';
}

export interface FinancialYear {
  id: number;
  yearCode: string;
  labelEn: string;
  labelSi: string;
  labelTa?: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  isClosed: boolean;
}

export interface InstitutionCategory {
  id: number;
  code: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
  isProvincialCouncil: boolean;
}

export interface BankAccount {
  id: number;
  institutionId: number;
  bankName: string;
  branchName: string;
  accountNumber: string;
  accountTitle: string;
  accountType: string;
  isActive: boolean;
}

export interface InstitutionRecord {
  id: number;
  institutionCode: string;
  nameEn: string;
  nameSi: string;
  nameTa?: string;
  categoryId: number;
  categoryNameEn?: string;
  categoryNameSi?: string;
  categoryNameTa?: string;
  institutionType: string;
  parentDepartmentEn: string;
  parentDepartmentSi: string;
  parentDepartmentTa?: string;
  district: string;
  divisionalSecretariat: string;
  addressEn: string;
  addressSi: string;
  addressTa?: string;
  telephone: string;
  email: string;
  headOfInstitution: string;
  accountOfficerName: string;
  accountOfficerContact: string;
  status: string;
  requiredReports?: string[];
  isPublicListed: boolean;
  isDemoData: boolean;
  bankAccounts?: BankAccount[];
  assignedUsers?: Array<{ id: number; email: string; fullName: string; isActive: boolean }>;
}

export interface PublicCircular {
  id: number;
  circularNumber: string;
  titleEn: string;
  titleSi: string;
  titleTa?: string;
  summaryEn: string;
  summarySi: string;
  summaryTa?: string;
  issuedDate: string;
  category: string;
  documentId?: number | null;
  documentFilename?: string | null;
  isPublished: boolean;
}

export interface PublicNotice {
  id: number;
  titleEn: string;
  titleSi: string;
  titleTa?: string;
  bodyEn: string;
  bodySi: string;
  bodyTa?: string;
  priority: string;
  publishedDate: string;
  expiryDate: string | null;
  isPublished: boolean;
}

export interface PublicDoc {
  id: number;
  titleEn: string;
  titleSi: string;
  titleTa?: string;
  descriptionEn: string;
  descriptionSi: string;
  descriptionTa?: string;
  category: string;
  templateCode: string;
  isPublished: boolean;
}
