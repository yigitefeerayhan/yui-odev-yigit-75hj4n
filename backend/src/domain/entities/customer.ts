export interface Customer {
  id: number;
  customerId: string;
  firstName: string;
  lastName: string;
  nationalId: string;
  email: string;
  phone: string;
  birthDate: string;
  createdDate: Date;
  sourceJobId: string;
  importedAt: Date;
}

export interface ValidatedCustomerRow {
  rowNumber: number;
  customerId: string;
  firstName: string;
  lastName: string;
  nationalId: string;
  email: string;
  phone: string;
  birthDate: string; // YYYY-MM-DD
  createdDate: string; // ISO-8601
  rawData: Record<string, string>;
}
