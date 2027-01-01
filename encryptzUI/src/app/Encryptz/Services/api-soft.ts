import { Observable, catchError, of } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiResponse } from '../Models/ApiModels';

/** A call refused for want of a right (403) becomes an unsuccessful answer, so the page can say which right is missing. Other errors stay errors. */
export function softRefusal<T>(call: Observable<ApiResponse<T>>): Observable<ApiResponse<T>> {
  return call.pipe(catchError((e: HttpErrorResponse) => {
    if (e?.status !== 403) throw e;
    return of({ success: false, message: e.error?.message ?? '', data: null } as unknown as ApiResponse<T>);
  }));
}
