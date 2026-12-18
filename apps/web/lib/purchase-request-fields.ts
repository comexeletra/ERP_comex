export type PurchaseRequestOperationalData = {
  scNumber?: string | null;
  scDate?: string | null;
  requester?: string | null;
  approvalDate?: string | null;
  necessityDate?: string | null;
  commercialPlanReceivedDate?: string | null;
};

export function purchaseRequestOperationalFields(choice?: PurchaseRequestOperationalData) {
  return {
    scNumber: choice?.scNumber ?? "",
    scDate: choice?.scDate ?? "",
    requester: choice?.requester ?? "",
    scApprovalDate: choice?.approvalDate ?? "",
    commercialPlanReceivedDate: choice?.commercialPlanReceivedDate ?? "",
  };
}

// A necessidade da SC preenche a dos itens da PO (que continua editável); SC sem necessidade não apaga a digitada.
export function purchaseRequestNecessityFields(choice?: PurchaseRequestOperationalData): { necessityDate?: string } {
  return choice?.necessityDate ? { necessityDate: choice.necessityDate } : {};
}
