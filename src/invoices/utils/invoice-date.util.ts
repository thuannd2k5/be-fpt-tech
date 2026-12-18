export const getDefaultInvoiceDueDate = (createdAt = new Date()): Date => {
  const dueDate = new Date(createdAt);
  dueDate.setDate(dueDate.getDate() + 7);
  return dueDate;
};
