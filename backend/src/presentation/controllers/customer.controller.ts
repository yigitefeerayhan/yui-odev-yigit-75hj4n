import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { ImportApplicationService } from '../../application/services/import-application.service';

const listCustomersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  jobId: z.string().uuid().optional(),
  search: z.string().max(120).optional(),
});

export class CustomerController {
  constructor(private readonly importService: ImportApplicationService) {}

  listCustomers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = listCustomersQuerySchema.parse(req.query);
      const result = await this.importService.listCustomers(query);
      res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  };
}
