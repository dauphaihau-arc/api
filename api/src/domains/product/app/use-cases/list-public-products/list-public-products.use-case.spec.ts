import type { CategoryRepository } from '~/domains/category/app/ports/category.repository';
import type { CatalogShipToResolver } from '../../services/catalog-ship-to.resolver';
import type { StorefrontProductQueryRepository } from '../../ports/storefront-product-query.repository';
import { ListPublicProductFacetsUseCase } from '../list-public-product-facets/list-public-product-facets.use-case';
import { ListPublicProductsUseCase } from './list-public-products.use-case';

type ProductRepositoryMock = Pick<
  jest.Mocked<StorefrontProductQueryRepository>,
  'listPublic' | 'listPublicFacets'
>;

type CategoryRepositoryMock = Pick<
  jest.Mocked<CategoryRepository>,
  'findById' | 'findByPublicId' | 'findAllByParentId' | 'findSelfAndDescendantIds' | 'findSelfAndDescendants'
>;

const createProductRepositoryMock = (): ProductRepositoryMock => ({
  listPublic: jest.fn(),
  listPublicFacets: jest.fn(),
});

const createCategoryRepositoryMock = (): CategoryRepositoryMock => {
  // Tests use the same string for public and internal identity, so public
  // resolution delegates to the existing internal-id behavior.
  const findById = jest.fn();

  return {
    findById,
    findByPublicId: jest.fn((publicId: string) => findById(publicId)),
    findAllByParentId: jest.fn(),
    findSelfAndDescendantIds: undefined,
    findSelfAndDescendants: undefined,
  };
};

const createCatalogShipToResolverMock = (): Pick<
  jest.Mocked<CatalogShipToResolver>,
  'resolve'
> => ({
  resolve: jest.fn(async (catalogShipTo?: string) => catalogShipTo),
});

const createUseCaseHarness = () => {
  const productRepository = createProductRepositoryMock();
  const categoryRepository = createCategoryRepositoryMock();
  const catalogShipToResolver = createCatalogShipToResolverMock();

  return {
    productRepository,
    categoryRepository,
    catalogShipToResolver,
    useCase: new ListPublicProductsUseCase(
      productRepository as never,
      categoryRepository as never,
      catalogShipToResolver as never,
    ),
    facetsUseCase: new ListPublicProductFacetsUseCase(
      productRepository as never,
      categoryRepository as never,
      catalogShipToResolver as never,
    ),
  };
};

const registerMissingCategorySpec = ({
  categoryRepository,
  productRepository,
  useCase,
}: Pick<
  ReturnType<typeof createUseCaseHarness>,
  'categoryRepository' | 'productRepository' | 'useCase'
>) => {
  it('returns an empty result when a requested category does not exist', async () => {
    categoryRepository.findById.mockResolvedValue(null);

    await expect(useCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'missing-category',
    })).resolves.toEqual({
      items: [],
      meta: {
        page: 1,
        limit: 12,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
    expect(productRepository.listPublic).not.toHaveBeenCalled();
  });
};

describe('ListPublicProductsUseCase', function () {
  const {
    productRepository,
    categoryRepository,
    catalogShipToResolver,
    useCase,
    facetsUseCase,
  } = createUseCaseHarness();

  beforeEach(() => {
    jest.clearAllMocks();
    catalogShipToResolver.resolve.mockImplementation(
      async (catalogShipTo?: string) => catalogShipTo,
    );
  });

  registerMissingCategorySpec({ categoryRepository, productRepository, useCase });

  it('validates catalog_ship_to before listing products', async () => {
    catalogShipToResolver.resolve.mockResolvedValueOnce('CA');
    productRepository.listPublic.mockResolvedValue({
      items: [],
      meta: {
        page: 1,
        limit: 12,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });

    await useCase.execute({ page: 1, limit: 12, catalogShipTo: 'ca' });

    expect(catalogShipToResolver.resolve).toHaveBeenCalledWith('ca');
    expect(productRepository.listPublic).toHaveBeenCalledWith(
      expect.objectContaining({ catalogShipTo: 'CA' }),
    );
  });

  it('validates catalog_ship_to before listing facets', async () => {
    catalogShipToResolver.resolve.mockResolvedValueOnce('CA');
    productRepository.listPublicFacets.mockResolvedValue([]);

    await facetsUseCase.execute({ page: 1, limit: 12, catalogShipTo: 'ca' });

    expect(catalogShipToResolver.resolve).toHaveBeenCalledWith('ca');
    expect(productRepository.listPublicFacets).toHaveBeenCalledWith(
      expect.objectContaining({ catalogShipTo: 'CA' }),
    );
  });

  it('uses the batched category subtree lookup when the repository supports it', async () => {
    const batchedCategoryRepository: CategoryRepositoryMock = {
      findById: jest.fn(),
      findByPublicId: jest.fn().mockResolvedValue({
        id: 'category-1',
        publicId: 'category-1',
        name: 'Category',
        rank: 1,
        attributes: [],
      }),
      findAllByParentId: jest.fn(),
      findSelfAndDescendantIds: jest.fn().mockResolvedValue([
        'category-1',
        'category-child-1',
        'category-child-2',
      ]),
    };
    const localUseCase = new ListPublicProductsUseCase(
      productRepository as never,
      batchedCategoryRepository as never,
      catalogShipToResolver as never,
    );
    productRepository.listPublic.mockResolvedValue({
      items: [],
      meta: {
        page: 1,
        limit: 12,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });

    await localUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
    });

    expect(batchedCategoryRepository.findSelfAndDescendantIds).toHaveBeenCalledWith('category-1');
    expect(batchedCategoryRepository.findById).not.toHaveBeenCalled();
    expect(batchedCategoryRepository.findAllByParentId).not.toHaveBeenCalled();
    expect(productRepository.listPublic).toHaveBeenCalledWith({
      page: 1,
      limit: 12,
      categoryIds: ['category-1', 'category-child-1', 'category-child-2'],
      search: undefined,
      title: undefined,
      isDigital: undefined,
      whoMade: undefined,
      minPriceMinor: undefined,
      maxPriceMinor: undefined,
      attributeFilters: undefined,
      order: undefined,
    });
  });

  it('normalizes id-based attribute filters for facet queries', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      attributes: [],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublicFacets.mockResolvedValue([]);

    await facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
      attributeFilters: [{
        attribute_id: 'attribute-1',
        selected_option_ids: ['option-1', 'option-2'],
        selected_option_keys: ['option_1', 'option_2'],
        attribute_name: '',
        selected_option_values: [],
      }],
    });

    expect(productRepository.listPublicFacets).toHaveBeenCalledWith({
      page: 1,
      limit: 12,
      categoryIds: ['category-1'],
      search: undefined,
      title: undefined,
      isDigital: undefined,
      whoMade: undefined,
      minPriceMinor: undefined,
      maxPriceMinor: undefined,
      attributeFilters: [{
        attributeId: 'attribute-1',
        selectedOptionIds: ['option-1', 'option-2'],
        selectedOptionKeys: ['option_1', 'option_2'],
        attributeName: '',
        selectedOptionValues: [],
      }],
      order: undefined,
    });
  });

  it('uses one category subtree lookup when merging public product facets', async () => {
    const batchedCategoryRepository: CategoryRepositoryMock = {
      findByPublicId: jest.fn().mockResolvedValue({
        id: 'shoes-category',
        publicId: 'shoes-category',
        parentId: 'fashion-category',
        name: 'Shoes',
        rank: 1,
        attributes: [],
      }),
      findById: jest.fn().mockImplementation(async (categoryId: string) => {
        if (categoryId === 'fashion-category') {
          return {
            id: 'fashion-category',
            name: 'Fashion',
            rank: 1,
            featuredFacetKeys: ['color', 'material'],
            attributes: [
              {
                id: 'attribute-fashion-color',
                key: 'color',
                name: 'Color',
                inputType: 'select',
                isRequired: false,
                rank: 1,
                options: [],
              },
              {
                id: 'attribute-fashion-material',
                key: 'material',
                name: 'Material',
                inputType: 'select',
                isRequired: false,
                rank: 2,
                options: [],
              },
            ],
          };
        }

        return null;
      }),
      findAllByParentId: jest.fn(),
      findSelfAndDescendantIds: jest.fn(),
      findSelfAndDescendants: jest.fn().mockResolvedValue([
        {
          id: 'shoes-category',
          parentId: 'fashion-category',
          name: 'Shoes',
          rank: 1,
          attributes: [],
        },
        {
          id: 'sneakers-category',
          parentId: 'shoes-category',
          name: 'Sneakers',
          rank: 1,
          attributes: [
            {
              id: 'attribute-sneakers-color',
              key: 'color',
              name: 'Color',
              inputType: 'select',
              isRequired: false,
              rank: 1,
              options: [{ id: 'option-white', value: 'White', rank: 1 }],
            },
            {
              id: 'attribute-sneakers-material',
              key: 'material',
              name: 'Material',
              inputType: 'select',
              isRequired: false,
              rank: 2,
              options: [{ id: 'option-canvas', value: 'Canvas', rank: 1 }],
            },
            {
              id: 'attribute-sneakers-size',
              key: 'shoe_size',
              name: 'Size',
              inputType: 'select',
              isRequired: false,
              rank: 3,
              options: [{ id: 'option-us-8', value: 'US 8', rank: 1 }],
            },
          ],
        },
        {
          id: 'boots-category',
          parentId: 'shoes-category',
          name: 'Boots',
          rank: 2,
          attributes: [
            {
              id: 'attribute-boots-color',
              key: 'color',
              name: 'Color',
              inputType: 'select',
              isRequired: false,
              rank: 1,
              options: [{ id: 'option-black', value: 'Black', rank: 1 }],
            },
            {
              id: 'attribute-boots-material',
              key: 'material',
              name: 'Material',
              inputType: 'select',
              isRequired: false,
              rank: 2,
              options: [{ id: 'option-leather', value: 'Leather', rank: 1 }],
            },
            {
              id: 'attribute-boots-size',
              key: 'shoe_size',
              name: 'Size',
              inputType: 'select',
              isRequired: false,
              rank: 3,
              options: [{ id: 'option-us-9', value: 'US 9', rank: 1 }],
            },
          ],
        },
      ]),
    };
    const localFacetsUseCase = new ListPublicProductFacetsUseCase(
      productRepository as never,
      batchedCategoryRepository as never,
      catalogShipToResolver as never,
    );
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
    ]);

    await expect(localFacetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'shoes-category',
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
      {
        facetKey: 'material',
        attributeName: 'Material',
        options: [],
      },
    ]);

    expect(batchedCategoryRepository.findSelfAndDescendants).toHaveBeenCalledWith('shoes-category');
    expect(batchedCategoryRepository.findSelfAndDescendantIds).not.toHaveBeenCalled();
    expect(batchedCategoryRepository.findAllByParentId).not.toHaveBeenCalled();
    expect(productRepository.listPublicFacets).toHaveBeenCalledWith({
      page: 1,
      limit: 12,
      categoryIds: ['shoes-category', 'sneakers-category', 'boots-category'],
      search: undefined,
      title: undefined,
      isDigital: undefined,
      whoMade: undefined,
      minPriceMinor: undefined,
      maxPriceMinor: undefined,
      attributeFilters: undefined,
      order: undefined,
    });
  });

  it('expands canonical shoe-size filter aliases for facet queries', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      attributes: [],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublicFacets.mockResolvedValue([]);

    await facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
      attributeFilters: [{
        attribute_id: 'shoe_size',
        selected_option_keys: ['eu_39'],
        attribute_name: 'shoe_size',
        selected_option_values: ['EU 39'],
      }],
    });

    expect(productRepository.listPublicFacets).toHaveBeenCalledWith({
      page: 1,
      limit: 12,
      categoryIds: ['category-1'],
      search: undefined,
      title: undefined,
      isDigital: undefined,
      whoMade: undefined,
      minPriceMinor: undefined,
      maxPriceMinor: undefined,
      attributeFilters: [{
        attributeId: 'shoe_size',
        selectedOptionKeys: ['us_6_5', 'eu_39', 'us_6_5_eu_39'],
        attributeName: 'shoe_size',
        selectedOptionValues: ['US 6.5 / EU 39', 'US 6.5', 'EU 39'],
      }],
      order: undefined,
    });
  });

  it('includes featured facets even when matching products have no options for them', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      featuredFacetKeys: ['color', 'material', 'gender'],
      attributes: [
        {
          id: 'attribute-color', key: 'color', name: 'Color', options: [{ value: 'Black' }], 
        },
        {
          id: 'attribute-material', key: 'material', name: 'Material', options: [{ value: 'Cotton' }], 
        },
        {
          id: 'attribute-gender', key: 'gender', name: 'Gender', options: [{ value: 'Unisex' }], 
        },
      ],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
      {
        facetKey: 'gender',
        attributeName: 'Gender',
        options: [],
      },
      {
        facetKey: 'material',
        attributeName: 'Material',
        options: [],
      },
    ]);
  });

  it('passes price bounds through to the product repository', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      attributes: [],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublic.mockResolvedValue({
      items: [],
      meta: {
        page: 1,
        limit: 12,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });

    await useCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
      minPrice: 20000,
      maxPrice: 50000,
    });

    expect(productRepository.listPublic).toHaveBeenCalledWith({
      page: 1,
      limit: 12,
      categoryIds: ['category-1'],
      search: undefined,
      title: undefined,
      isDigital: undefined,
      whoMade: undefined,
      minPriceMinor: 20000,
      maxPriceMinor: 50000,
      attributeFilters: undefined,
      order: undefined,
    });
  });

  it('inherits featured facets from the nearest ancestor for leaf categories', async () => {
    categoryRepository.findById.mockImplementation(async (categoryId: string) => {
      if (categoryId === 'leaf-category') {
        return {
          id: 'leaf-category',
          parentId: 'fashion-category',
          featuredFacetKeys: [],
          attributes: [
            {
              id: 'attribute-size', key: 'size', name: 'Size', options: [], 
            },
            {
              id: 'attribute-color-leaf', key: 'color', name: 'Color', options: [], 
            },
          ],
        } as never;
      }

      if (categoryId === 'fashion-category') {
        return {
          id: 'fashion-category',
          featuredFacetKeys: ['color', 'material', 'gender'],
          attributes: [
            {
              id: 'attribute-color', key: 'color', name: 'Color', options: [{ value: 'Blue' }], 
            },
            {
              id: 'attribute-material', key: 'material', name: 'Material', options: [{ value: 'Cotton' }], 
            },
            {
              id: 'attribute-gender', key: 'gender', name: 'Gender', options: [{ value: 'Male' }], 
            },
          ],
        } as never;
      }

      return null;
    });
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'size',
        attributeName: 'Size',
        options: [{ optionKey: 'l', value: 'L' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'leaf-category',
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [],
      },
      {
        facetKey: 'gender',
        attributeName: 'Gender',
        options: [],
      },
      {
        facetKey: 'material',
        attributeName: 'Material',
        options: [],
      },
      {
        facetKey: 'size',
        attributeName: 'Size',
        options: [{ optionKey: 'l', value: 'L' }],
      },
    ]);
  });

  it('resolves inherited featured facet labels from descendant category attributes', async () => {
    categoryRepository.findById.mockImplementation(async (categoryId: string) => {
      if (categoryId === 'shoes-category') {
        return {
          id: 'shoes-category',
          parentId: 'fashion-category',
          attributes: [],
        } as never;
      }

      if (categoryId === 'fashion-category') {
        return {
          id: 'fashion-category',
          featuredFacetKeys: ['color', 'material', 'gender'],
          attributes: [],
        } as never;
      }

      return null;
    });
    categoryRepository.findAllByParentId.mockImplementation(async (parentId?: string) => {
      if (parentId === 'shoes-category') {
        return [
          {
            id: 'sneakers-category',
            parentId: 'shoes-category',
            attributes: [
              {
                id: 'attribute-color', key: 'color', name: 'Color', options: [{ value: 'White' }], 
              },
              {
                id: 'attribute-material', key: 'material', name: 'Material', options: [{ value: 'Canvas' }], 
              },
              {
                id: 'attribute-gender', key: 'gender', name: 'Gender', options: [{ value: 'Unisex' }], 
              },
            ],
          },
        ] as never;
      }

      return [];
    });
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'shoes-category',
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
      {
        facetKey: 'gender',
        attributeName: 'Gender',
        options: [],
      },
      {
        facetKey: 'material',
        attributeName: 'Material',
        options: [],
      },
    ]);
  });

  it('includes subtree-common leaf facets for narrow branch categories', async () => {
    categoryRepository.findById.mockImplementation(async (categoryId: string) => {
      if (categoryId === 'shoes-category') {
        return {
          id: 'shoes-category',
          parentId: 'fashion-category',
          attributes: [],
        } as never;
      }

      if (categoryId === 'fashion-category') {
        return {
          id: 'fashion-category',
          featuredFacetKeys: ['color', 'material', 'gender'],
          attributes: [],
        } as never;
      }

      return null;
    });
    categoryRepository.findAllByParentId.mockImplementation(async (parentId?: string) => {
      if (parentId === 'shoes-category') {
        return [
          {
            id: 'sneakers-category',
            parentId: 'shoes-category',
            attributes: [
              {
                id: 'attribute-color', key: 'color', name: 'Color', options: [{ value: 'White' }], 
              },
              {
                id: 'attribute-material', key: 'material', name: 'Material', options: [{ value: 'Canvas' }], 
              },
              {
                id: 'attribute-gender', key: 'gender', name: 'Gender', options: [{ value: 'Unisex' }], 
              },
              {
                id: 'attribute-shoe-size', key: 'shoe_size', name: 'Size', options: [{ value: 'US 8' }], 
              },
              {
                id: 'attribute-style', key: 'style', name: 'Style', options: [{ value: 'Minimal' }], 
              },
            ],
          },
          {
            id: 'boots-category',
            parentId: 'shoes-category',
            attributes: [
              {
                id: 'attribute-color-2', key: 'color', name: 'Color', options: [{ value: 'Black' }], 
              },
              {
                id: 'attribute-material-2', key: 'material', name: 'Material', options: [{ value: 'Leather' }], 
              },
              {
                id: 'attribute-gender-2', key: 'gender', name: 'Gender', options: [{ value: 'Unisex' }], 
              },
              {
                id: 'attribute-shoe-size-2', key: 'shoe_size', name: 'Size', options: [{ value: 'US 9' }], 
              },
              {
                id: 'attribute-style-2', key: 'style', name: 'Style', options: [{ value: 'Classic' }], 
              },
            ],
          },
        ] as never;
      }

      if (parentId === 'sneakers-category' || parentId === 'boots-category') {
        return [];
      }

      return [];
    });
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'shoes-category',
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
      {
        facetKey: 'gender',
        attributeName: 'Gender',
        options: [],
      },
      {
        facetKey: 'material',
        attributeName: 'Material',
        options: [],
      },
    ]);
  });

  it('removes non-featured facets with no options', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      featuredFacetKeys: ['color'],
      attributes: [
        {
          id: 'attribute-color', key: 'color', name: 'Color', options: [{ value: 'Black' }], 
        },
      ],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'size',
        attributeName: 'Size',
        options: [],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [],
      },
    ]);
  });

  it('does not inject configured taxonomy options that no eligible product matches', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      featuredFacetKeys: ['color', 'material'],
      attributes: [
        {
          id: 'attribute-color',
          key: 'color',
          name: 'Color',
          options: [{ value: 'Black' }, { value: 'White' }, { value: 'Red' }],
        },
        {
          id: 'attribute-material',
          key: 'material',
          name: 'Material',
          options: [{ value: 'Cotton' }, { value: 'Linen' }],
        },
      ],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    // The repository already applies the active filters (own filter excluded),
    // so Color only reports the options an eligible product actually has.
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
      attributeFilters: [{
        attribute_id: 'color',
        selected_option_keys: ['black'],
        attribute_name: 'color',
        selected_option_values: ['Black'],
      }],
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'black', value: 'Black' }],
      },
      {
        facetKey: 'material',
        attributeName: 'Material',
        options: [],
      },
    ]);
  });

  it('keeps the shopper selection visible when other filters exclude it from the live buckets', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      featuredFacetKeys: ['color'],
      attributes: [
        {
          id: 'attribute-color',
          key: 'color',
          name: 'Color',
          options: [{ value: 'Black' }, { value: 'White' }],
        },
      ],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    // Nothing eligible is Black under the other active filter, but the
    // shopper's own selection must stay visible so it can be cleared.
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [{ optionKey: 'white', value: 'White' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
      attributeFilters: [{
        attribute_id: 'color',
        selected_option_keys: ['black'],
        attribute_name: 'color',
        selected_option_values: ['Black'],
      }],
    })).resolves.toEqual([
      {
        facetKey: 'color',
        attributeName: 'Color',
        options: [
          { optionKey: 'black', value: 'Black' },
          { optionKey: 'white', value: 'White' },
        ],
      },
    ]);
  });

  it('keeps the repository deterministic label on a stable-key collision', async () => {
    categoryRepository.findById.mockResolvedValue({
      id: 'category-1',
      featuredFacetKeys: ['material'],
      attributes: [
        {
          id: 'attribute-material-z',
          key: 'material',
          name: 'Zzz Material',
          options: [{ value: 'Cotton' }],
        },
      ],
    } as never);
    categoryRepository.findAllByParentId.mockResolvedValue([]);
    productRepository.listPublicFacets.mockResolvedValue([
      {
        facetKey: 'material',
        attributeName: 'Aaa Material',
        options: [{ optionKey: 'cotton', value: 'Cotton' }],
      },
    ]);

    await expect(facetsUseCase.execute({
      page: 1,
      limit: 12,
      categoryId: 'category-1',
    })).resolves.toEqual([
      {
        facetKey: 'material',
        attributeName: 'Aaa Material',
        options: [{ optionKey: 'cotton', value: 'Cotton' }],
      },
    ]);
  });
});
